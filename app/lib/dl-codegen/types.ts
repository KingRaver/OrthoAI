export interface CodeDataset {
  inputs: string[];
  targets: string[];
}

export interface DLConfig {
  hiddenLayers: number[];
  dropout: number;
  lr: number;
  epochs: number;
  batchSize: number;
  embeddingDim: number;
}

export interface Prediction {
  completion: string;
  confidence: number;
  features: Float32Array;
}

/** What a training run reports (R1-34). The held-out figures are on code the model never trained on. */
export interface TrainResult {
  /** Loss and accuracy on the training set, scored after training. */
  loss: number;
  accuracy: number;
  /** Loss and accuracy on the held-out set. */
  testLoss: number;
  testAccuracy: number;
  /** Held-out accuracy of always answering the most common training answer. */
  baselineAccuracy: number;
  /** True when testAccuracy is above baselineAccuracy. */
  beatsBaseline: boolean;
  trainExamples: number;
  testExamples: number;
  vocabSize: number;
}
