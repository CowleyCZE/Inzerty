import type { Request, Response } from 'express';
import { dailyReport } from './match-meta.controller.js';

export const daily = dailyReport;

