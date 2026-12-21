/**
 * MCP zápisové/externí/destruktivní nástroje (fáze 3). Ve fázi 2 prázdné —
 * server registruje pouze read-only nástroje z read-tools.ts.
 */
import type { ToolDef } from './read-tools.js';

export const writeTools: ToolDef[] = [];
