/**
 * Database Controller - Správa databáze
 */

import type { Request, Response } from 'express';
import { clearDatabase } from '../database.js';
import { backupSqliteDb } from '../database/connection.js';
import { pushRuntimeLog } from '../utils/logger.js';

export const clear = async (req: Request, res: Response): Promise<void> => {
  if (req.body?.confirm !== 'SMAZAT') {
    res.status(400).json({ success: false, message: 'Mazání vyžaduje tělo { "confirm": "SMAZAT" }.' });
    return;
  }
  try {
    const backup = await backupSqliteDb();
    await clearDatabase();
    pushRuntimeLog('Databáze byla vymazána.', 'success');
    res.json({ success: true, message: 'Databáze byla vymazána.', backup: backup ? 'vytvořena' : null });
  } catch (error) {
    pushRuntimeLog(`Chyba při mazání databáze: ${error instanceof Error ? error.message : 'Neznámá chyba'}`, 'error');
    res.status(500).json({ success: false, message: 'Mazání databáze selhalo.' });
  }
};
