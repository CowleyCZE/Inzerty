/**
 * Transaction Management
 *
 * Provides transaction wrapper for SQLite
 */

import { getSqliteDb } from './connection.js';

/** Transaction callback function type */
export type TransactionCallback<T> = (db: any) => Promise<T>;

/**
 * Run a database transaction (BEGIN TRANSACTION/COMMIT/ROLLBACK).
 *
 * @param callback - Async function to execute within transaction
 * @returns Result of the callback function
 * @throws Error if transaction fails (automatically rolled back)
 */
export const runTransaction = async <T>(callback: TransactionCallback<T>): Promise<T> => {
  const db = await getSqliteDb();

  await db.exec('PRAGMA foreign_keys = OFF;');
  await db.exec('BEGIN TRANSACTION;');

  try {
    const result = await callback(db);
    await db.exec('COMMIT;');
    return result;
  } catch (error) {
    await db.exec('ROLLBACK;');
    throw error;
  } finally {
    await db.exec('PRAGMA foreign_keys = ON;');
  }
};

/**
 * Run a transaction with retry logic for SQLite busy errors.
 *
 * @param callback - Async function to execute within transaction
 * @param retries - Number of retry attempts (default: 3)
 * @param delayMs - Delay between retries in milliseconds (default: 100)
 * @returns Result of the callback function
 * @throws Error if all retries fail
 */
export const runTransactionWithRetry = async <T>(
  callback: TransactionCallback<T>,
  retries: number = 3,
  delayMs: number = 100,
): Promise<T> => {
  let lastError: Error | null = null;

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      return await runTransaction(callback);
    } catch (error: any) {
      lastError = error;

      const isRetryableError =
        error.code === 'SQLITE_BUSY' ||
        error.message.includes('database is locked');

      if (!isRetryableError || attempt === retries) {
        throw error;
      }

      await new Promise((resolve) => setTimeout(resolve, delayMs * attempt));
    }
  }

  throw lastError;
};

/** Execute multiple operations in a batch within a transaction */
export const runBatch = async <T>(operations: Array<(db: any) => Promise<T>>): Promise<T[]> =>
  runTransaction(async (db) => {
    const results: T[] = [];
    for (const operation of operations) {
      results.push(await operation(db));
    }
    return results;
  });
