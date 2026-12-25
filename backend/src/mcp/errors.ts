/**
 * Strukturované chyby MCP nástrojů (audit 2026-12-25, bod 6).
 * Zpětná kompatibilita: text chyby v content zůstává původní zpráva,
 * strukturovaný tvar se přidává do structuredContent.error.
 */
export type McpErrorCategory =
  | 'validation' | 'not_found' | 'conflict' | 'confirmation'
  | 'rate_limit' | 'external' | 'configuration' | 'internal';

export class McpToolError extends Error {
  constructor(
    public code: string,
    public category: McpErrorCategory,
    message: string,
    public recommendedAction: string,
    public retryable = false,
  ) {
    super(message);
    this.name = 'McpToolError';
  }
}

export const validationError = (message: string): McpToolError =>
  new McpToolError('invalid_arguments', 'validation', message,
    'Oprav argumenty podle schématu nástroje a zavolej ho znovu.');

export const notFoundError = (message: string): McpToolError =>
  new McpToolError('not_found', 'not_found', message,
    'Ověř identifikátor, případně nejdřív načti seznam příslušných položek.');

export const confirmationError = (code: string, message: string): McpToolError =>
  new McpToolError(code, 'confirmation', message,
    'Zopakuj dry_run bez confirm_token a potvrď se stejnými parametry a novým tokenem.');

/** Odstraní z chybové zprávy hodnoty, které vypadají jako tajemství. */
export const redactErrorMessage = (message: string): string => message
  .replace(/(api[_-]?key|token|secret|password|passwd|webhook)\s*[=:]\s*\S+/gi, '$1=••••')
  .replace(/([a-z][a-z0-9+.-]*:\/\/)[^/@\s]+@/gi, '$1••••@')
  .slice(0, 2000);

/**
 * Klasifikace prostých chyb z hlubších vrstev (služby, kontrolery).
 * Závazný je code/category, text zprávy se může měnit.
 */
export const classifyError = (err: unknown): McpToolError => {
  if (err instanceof McpToolError) return err;
  const message = err instanceof Error ? err.message : 'Nástroj selhal.';
  const m = message.toLowerCase();
  if (/rate limit|příliš mnoho|429/.test(m)) {
    return new McpToolError('rate_limited', 'rate_limit', message,
      'Počkej a zkus to později; neopakuj volání okamžitě.', true);
  }
  if (/potvrzovací token|confirm_token/.test(m)) {
    return confirmationError('confirmation_invalid', message);
  }
  if (/commit|hash/.test(m) && /neshod|neplat|očekáv|expected|mismatch/.test(m)) {
    return new McpToolError('system_update_mismatch', 'conflict', message,
      'Zopakuj dry_run aktualizace a potvrď hash commitu z jeho výsledku.');
  }
  if (/už běží|konflikt|conflict/.test(m)) {
    return new McpToolError('job_conflict', 'conflict', message,
      'Počkej na dokončení běžícího jobu (inzerty_jobs_list) a pak to zkus znovu.');
  }
  if (/nenalezen|neexistuje|not found/.test(m)) return notFoundError(message);
  if (/musí být|zadejte|zadej|povinn|neplatn/.test(m)) return validationError(message);
  if (/není nakonfigurován|není nastaven|chybí.*(klíč|token|webhook|smtp)|not configured/.test(m)) {
    return new McpToolError('not_configured', 'configuration', message,
      'Doplň chybějící konfiguraci v nastavení aplikace nebo backend/.env.');
  }
  if (/odeslání|odeslat|e-mail|alert|webhook|sheets|ollama|bazoš|síť|network|econn|timeout/.test(m)) {
    return new McpToolError('external_service_failed', 'external', message,
      'Ověř dostupnost externí služby a její konfiguraci, pak to zkus znovu.', true);
  }
  return new McpToolError('internal_error', 'internal', message,
    'Zkontroluj inzerty_health a inzerty_logs_list; při opakování chybu nahlas.');
};

export interface StructuredToolError {
  code: string;
  category: McpErrorCategory;
  message: string;
  recommendedAction: string;
  retryable: boolean;
  tool: string;
  risk: string;
}

export const toolErrorResult = (err: unknown, tool: { name: string; risk: string }) => {
  const classified = classifyError(err);
  const message = redactErrorMessage(classified.message);
  const error: StructuredToolError = {
    code: classified.code,
    category: classified.category,
    message,
    recommendedAction: classified.recommendedAction,
    retryable: classified.retryable,
    tool: tool.name,
    risk: tool.risk,
  };
  return {
    isError: true as const,
    content: [{ type: 'text' as const, text: message }],
    structuredContent: { error },
    classified,
  };
};
