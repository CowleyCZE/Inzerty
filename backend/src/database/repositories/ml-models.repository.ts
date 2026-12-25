/**
 * ML Models Repository
 * 
 * Database operations for ml_models table
 */

import { getSqliteDb } from '../connection.js';
import type { MLModelRow } from '../types.js';

export interface MLModelInput {
  modelName: string;
  modelType: 'priority_scorer' | 'fraud_detector' | 'match_recommender' | 'price_predictor';
  version: string;
  modelData?: any;
  accuracy?: number;
  isActive?: boolean;
}

/**
 * Save ML model
 */
export const saveMLModel = async (input: MLModelInput): Promise<void> => {
  

  const db = await getSqliteDb();
  await db.run(
    `INSERT INTO ml_models (model_name, model_type, version, model_data, trained_at, accuracy, is_active)
     VALUES (?, ?, ?, ?, datetime('now'), ?, ?)
     ON CONFLICT(model_name, version) DO UPDATE SET
     model_data = excluded.model_data,
     trained_at = datetime('now'),
     accuracy = excluded.accuracy,
     is_active = excluded.is_active`,
    [
      input.modelName,
      input.modelType,
      input.version,
      input.modelData ? JSON.stringify(input.modelData) : null,
      input.accuracy || null,
      input.isActive ? 1 : 0,
    ],
  );
};

/**
 * Get ML model by name and version
 */
export const getMLModel = async (
  modelName: string,
  version?: string
): Promise<MLModelRow | null> => {
  

  const db = await getSqliteDb();
  if (version) {
    const row = await db.get<MLModelRow>(
      `SELECT * FROM ml_models WHERE model_name = ? AND version = ?`,
      [modelName, version],
    );
    return row !== undefined ? row : null;
  }
  
  // Get latest active version
  const row = await db.get<MLModelRow>(
    `SELECT * FROM ml_models WHERE model_name = ? AND is_active = 1 ORDER BY trained_at DESC LIMIT 1`,
    [modelName],
  );
  return row !== undefined ? row : null;
};

/**
 * Get all ML models
 */
export const getAllMLModels = async (): Promise<MLModelRow[]> => {
  

  const db = await getSqliteDb();
  return db.all<MLModelRow[]>(
    `SELECT * FROM ml_models ORDER BY model_name, version DESC`,
  );
};

/**
 * Get active ML models
 */
export const getActiveMLModels = async (): Promise<MLModelRow[]> => {
  

  const db = await getSqliteDb();
  return db.all<MLModelRow[]>(
    `SELECT * FROM ml_models WHERE is_active = 1 ORDER BY model_name`,
  );
};

/**
 * Set model as active/inactive
 */
export const setModelActive = async (
  modelName: string,
  version: string,
  isActive: boolean
): Promise<void> => {
  

  const db = await getSqliteDb();
  await db.run(
    `UPDATE ml_models SET is_active = ? WHERE model_name = ? AND version = ?`,
    [isActive ? 1 : 0, modelName, version],
  );
};

/**
 * Delete ML model
 */
export const deleteMLModel = async (
  modelName: string,
  version: string
): Promise<void> => {
  

  const db = await getSqliteDb();
  await db.run(
    `DELETE FROM ml_models WHERE model_name = ? AND version = ?`,
    [modelName, version],
  );
};

/**
 * Get models by type
 */
export const getModelsByType = async (
  modelType: string
): Promise<MLModelRow[]> => {
  

  const db = await getSqliteDb();
  return db.all<MLModelRow[]>(
    `SELECT * FROM ml_models WHERE model_type = ? ORDER BY trained_at DESC`,
    [modelType],
  );
};
