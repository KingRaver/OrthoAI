// lib/dl-codegen/train.ts
// Training pipeline via the Flask server: real answers, a held-out set, and a plain baseline to beat (R1-34).
import type { DLConfig, TrainResult } from './types';
import { majorityBaseline } from './dataset';

const FLASK_HOST = process.env.DL_SERVER_HOST || 'http://127.0.0.1:5001';

export interface TrainingSet {
  features: Float32Array[];
  /** Index into the vocabulary of each example's correct answer. */
  targets: number[];
}

export async function trainModel(
  train: TrainingSet,
  test: TrainingSet,
  vocabSize: number,
  modelPath: string,
  config: DLConfig
): Promise<TrainResult> {
  if (train.features.length !== train.targets.length || test.features.length !== test.targets.length) {
    throw new Error('Training failed: every example needs exactly one correct answer');
  }
  try {
    const response = await fetch(`${FLASK_HOST}/train`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        dataset: train.features.map((arr) => Array.from(arr)),
        targets: train.targets,
        testDataset: test.features.map((arr) => Array.from(arr)),
        testTargets: test.targets,
        vocabSize,
        modelPath,
        config: {
          batchSize: config.batchSize,
          epochs: config.epochs,
          lr: config.lr,
          hiddenLayers: config.hiddenLayers,
          dropout: config.dropout
        }
      })
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Training failed: ${response.status} ${response.statusText} - ${errorText}`);
    }

    const result = await response.json();
    const baselineAccuracy = majorityBaseline(train.targets, test.targets);

    return {
      loss: result.loss,
      accuracy: result.accuracy,
      testLoss: result.testLoss,
      testAccuracy: result.testAccuracy,
      baselineAccuracy,
      beatsBaseline: result.testAccuracy > baselineAccuracy,
      trainExamples: result.trainExamples,
      testExamples: result.testExamples,
      vocabSize
    };
  } catch (error) {
    console.error('[Train] Training error:', error);
    throw error;
  }
}
