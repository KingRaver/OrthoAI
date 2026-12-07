# python/dl-codegen/server.py
# Production Flask + PyTorch server for DL training/inference
from flask import Flask, request, jsonify
import torch
import torch.nn as nn
import torch.optim as optim
from torch.utils.data import DataLoader, TensorDataset
import json
import os
import sys
import threading
sys.path.append(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

app = Flask(__name__)
# Force CPU mode for stability with Gunicorn workers (MPS has multi-process issues)
device = torch.device('cpu')

# Thread lock for model loading (thread-safe for gunicorn workers)
model_lock = threading.Lock()

class DeepCodeNet(nn.Module):
    def __init__(self, input_dim=544, hidden_dims=(512, 256, 128, 64), dropout=0.2, vocab_size=100):
        super().__init__()
        layers = []
        prev_dim = input_dim
        
        for h in hidden_dims:
            layers.extend([
                nn.Linear(prev_dim, h),
                nn.ReLU(),
                nn.BatchNorm1d(h),
                nn.Dropout(dropout)
            ])
            prev_dim = h
        
        layers.append(nn.Linear(prev_dim, vocab_size))
        self.net = nn.Sequential(*layers)
    
    def forward(self, x):
        return self.net(x)

model = None
optimizer = None
criterion = nn.CrossEntropyLoss()

def _batches_loss_and_accuracy(net, features, targets):
    """Loss and accuracy of `net` on a whole set, with dropout and BatchNorm in eval mode."""
    net.eval()
    with torch.no_grad():
        logits = net(features)
        loss = criterion(logits, targets).item()
        accuracy = (logits.argmax(1) == targets).float().mean().item()
    return loss, accuracy

@app.route('/train', methods=['POST'])
def train():
    global model, optimizer
    data = request.json

    if not data:
        return jsonify({'error': 'No JSON data provided'}), 400

    # R1-34: the correct answers come from the caller. Without them there is nothing to learn from.
    for key in ('dataset', 'targets', 'testDataset', 'testTargets', 'vocabSize', 'modelPath', 'config'):
        if key not in data:
            return jsonify({'error': f"Missing '{key}'"}), 400

    vocab_size = int(data['vocabSize'])
    config = data['config']
    dataset = torch.tensor(data['dataset'], dtype=torch.float32)
    targets = torch.tensor(data['targets'], dtype=torch.long)
    test_dataset = torch.tensor(data['testDataset'], dtype=torch.float32)
    test_targets = torch.tensor(data['testTargets'], dtype=torch.long)

    if dataset.shape[0] != targets.shape[0] or test_dataset.shape[0] != test_targets.shape[0]:
        return jsonify({'error': 'Each example needs exactly one target'}), 400
    if dataset.shape[0] == 0 or test_dataset.shape[0] == 0:
        return jsonify({'error': 'Training and held-out sets must both have examples'}), 400
    for name, t in (('targets', targets), ('testTargets', test_targets)):
        if t.min().item() < 0 or t.max().item() >= vocab_size:
            return jsonify({'error': f"'{name}' has an index outside the vocabulary of {vocab_size}"}), 400

    torch.manual_seed(int(config.get('seed', 0)))

    train_ds = TensorDataset(dataset, targets)
    loader = DataLoader(train_ds, batch_size=config['batchSize'], shuffle=True)

    new_model = DeepCodeNet(
        input_dim=dataset.shape[1],
        hidden_dims=config.get('hiddenLayers', (512, 256, 128, 64)),
        dropout=config.get('dropout', 0.2),
        vocab_size=vocab_size,
    ).to(device)
    new_optimizer = optim.Adam(new_model.parameters(), lr=config['lr'], weight_decay=1e-4)

    for epoch in range(config['epochs']):
        new_model.train()
        for batch_x, batch_y in loader:
            batch_x, batch_y = batch_x.to(device), batch_y.to(device)

            new_optimizer.zero_grad()
            out = new_model(batch_x)
            loss = criterion(out, batch_y)
            loss.backward()

            torch.nn.utils.clip_grad_norm_(new_model.parameters(), 1.0)
            new_optimizer.step()

    # Scored once, in eval mode, after training: the training set and the files it never saw.
    train_loss, train_accuracy = _batches_loss_and_accuracy(new_model, dataset.to(device), targets.to(device))
    test_loss, test_accuracy = _batches_loss_and_accuracy(new_model, test_dataset.to(device), test_targets.to(device))

    os.makedirs(os.path.dirname(os.path.abspath(data['modelPath'])), exist_ok=True)
    torch.save({
        'state_dict': new_model.state_dict(),
        'input_dim': dataset.shape[1],
        'hidden_dims': list(config.get('hiddenLayers', (512, 256, 128, 64))),
        'dropout': config.get('dropout', 0.2),
        'vocab_size': vocab_size,
    }, data['modelPath'])

    with model_lock:
        model, optimizer = new_model, new_optimizer

    return jsonify({
        'loss': train_loss,
        'accuracy': train_accuracy,
        'testLoss': test_loss,
        'testAccuracy': test_accuracy,
        'trainExamples': int(dataset.shape[0]),
        'testExamples': int(test_dataset.shape[0]),
    })

@app.route('/predict', methods=['POST'])
def predict():
    global model
    data = request.json

    if not data:
        return jsonify({'error': 'No JSON data provided'}), 400

    try:
        # Thread-safe model loading with double-checked locking
        if model is None:
            with model_lock:
                # Double-check inside lock to prevent race condition
                if model is None:
                    if 'modelPath' not in data or not os.path.exists(data['modelPath']):
                        return jsonify({'error': 'Model file not found or not trained yet'}), 404

                    saved = torch.load(data['modelPath'], map_location=device, weights_only=True)
                    loaded = DeepCodeNet(
                        input_dim=saved['input_dim'],
                        hidden_dims=saved['hidden_dims'],
                        dropout=saved['dropout'],
                        vocab_size=saved['vocab_size'],
                    )
                    loaded.load_state_dict(saved['state_dict'])
                    loaded.to(device)
                    loaded.eval()
                    model = loaded
                    print(f"[Flask] Model loaded on device: {device}")

        features = torch.tensor([data['features']], dtype=torch.float32).to(device)

        # Ensure model is in eval mode (disables dropout and changes BatchNorm behavior)
        model.eval()
        with torch.no_grad():
            logits = model(features)
            probs = torch.softmax(logits, dim=-1)
            pred = probs.argmax(-1).cpu().numpy()[0]

        return jsonify({'completion_idx': int(pred), 'confidence': float(probs.max())})

    except Exception as e:
        print(f"[Flask] Prediction error: {e}", file=sys.stderr)
        return jsonify({'error': f'Prediction failed: {str(e)}'}), 500

if __name__ == '__main__':
    app.run(host='127.0.0.1', port=5001, debug=False)
