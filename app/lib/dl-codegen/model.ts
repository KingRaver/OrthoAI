// lib/dl-codegen/model.ts
// PyTorch deep NN via Flask server - multi-layer feedforward for code completion
import fs from 'fs/promises';
import type { Prediction } from './types';

const FLASK_HOST = process.env.DL_SERVER_HOST || 'http://127.0.0.1:5001';

export async function loadModel(modelPath: string): Promise<string> {
  // Flask server loads model on-demand during prediction
  // Just return the model path for the predict call
  return modelPath;
}

export async function predictCodeCompletion(
  modelPath: string,
  inputFeatures: Float32Array[]
): Promise<Prediction> {
  try {
    const response = await fetch(`${FLASK_HOST}/predict`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        modelPath,
        features: Array.from(inputFeatures[0]) // Convert Float32Array to regular array for JSON
      })
    });

    if (response.status === 404) {
      throw new Error('No trained model yet. Train one first (POST /api/dl-codegen/train).');
    }
    if (!response.ok) {
      throw new Error(`Prediction failed: ${response.status} ${response.statusText}`);
    }

    const result = await response.json();

    // Flask returns: { completion_idx: number, confidence: number }
    const completion = await decodePrediction(modelPath, result.completion_idx);

    return {
      completion,
      confidence: result.confidence,
      features: inputFeatures[0]
    };
  } catch (error) {
    console.error('[Model] Prediction error:', error);
    throw error;
  }
}

export function vocabularyPath(modelPath: string): string {
  return `${modelPath}.vocab.json`;
}

/** The answers the model was trained on, saved next to it by training (R1-34). */
export async function saveVocabulary(modelPath: string, vocab: string[]): Promise<void> {
  await fs.writeFile(vocabularyPath(modelPath), JSON.stringify(vocab), 'utf-8');
}

async function decodePrediction(modelPath: string, idx: number): Promise<string> {
  const vocab: string[] = JSON.parse(await fs.readFile(vocabularyPath(modelPath), 'utf-8'));
  const token = vocab[idx];
  // The last entry stands for every answer outside the vocabulary; it is not a completion.
  return token === undefined || idx === vocab.length - 1 ? '' : token;
}
