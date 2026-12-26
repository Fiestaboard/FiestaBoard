import { ApiError } from "@/lib/api/core";

/**
 * The per-field messages of a rejected plugin config, or null when the
 * failure was something else. The hub answers a config that fails the
 * manifest's rules with `detail: {message, errors: string[]}`
 * (`src/plugins/routes.py`, PluginConfigInvalid).
 */
export function pluginConfigErrors(error: unknown): string[] | null {
  if (!(error instanceof ApiError)) return null;
  const detail = error.detail as { errors?: unknown } | undefined;
  if (!detail || typeof detail !== "object" || !Array.isArray(detail.errors)) return null;
  const messages = detail.errors.filter((message): message is string => typeof message === "string" && !!message);
  return messages.length > 0 ? messages : null;
}

export interface MappedConfigErrors {
  /** Messages each pinned to the settings field they are about. */
  fields: Record<string, string[]>;
  /** Messages that name no field the form shows. */
  general: string[];
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A field's title as messages spell it: "Refresh Interval (seconds)" → "refresh interval". */
const titleStem = (title: string) =>
  title
    .replace(/\([^)]*\)/g, "")
    .trim()
    .toLowerCase();

/**
 * Pin the hub's free-text validation messages to settings fields. Plugins
 * write these messages by hand, so a message is matched to a field when it
 * names the field's key ("choices[2] must be…") or starts with or contains
 * its title ("Refresh interval must be at least 60 seconds"). The longest
 * match wins, so "API Key …" goes to `api_key` and not to a field titled
 * "API". Duplicates (the base class and a plugin can both check the refresh
 * interval) are reported once.
 */
export function mapConfigErrors(
  messages: string[],
  properties: Record<string, { title?: string }>,
): MappedConfigErrors {
  const fields: Record<string, string[]> = {};
  const general: string[] = [];
  for (const message of new Set(messages)) {
    const lower = message.toLowerCase();
    let best: { key: string; length: number } | null = null;
    for (const [key, property] of Object.entries(properties)) {
      const candidates = [key.toLowerCase(), property.title ? titleStem(property.title) : ""];
      for (const candidate of candidates) {
        if (!candidate) continue;
        if (!new RegExp(`(^|[^a-z0-9_])${escape(candidate)}($|[^a-z0-9_])`).test(lower)) continue;
        if (!best || candidate.length > best.length) best = { key, length: candidate.length };
      }
    }
    if (best) (fields[best.key] ??= []).push(message);
    else general.push(message);
  }
  return { fields, general };
}

/** One failure of a display's settings against its output's schema (`src/outputs/output_config.py`). */
export interface OutputConfigFieldError {
  /** Dotted path inside `output_config`; a missing required property names that property. */
  field: string;
  /** The JSON-schema rule that failed: `maximum`, `required`, `pattern`, … */
  keyword: string;
  /** The server's English text, for logs; the UI words its own. */
  message: string;
  /** The bound of a bound rule (`maximum`, `minLength`, …). */
  limit?: number;
}

/**
 * The per-field failures of a display create the hub refused by the output's
 * settings schema (`detail: {message, errors: [{field, keyword, message}]}`),
 * or null when the failure was something else.
 */
export function outputConfigFieldErrors(error: unknown): OutputConfigFieldError[] | null {
  if (!(error instanceof ApiError)) return null;
  const detail = error.detail as { errors?: unknown } | undefined;
  if (!detail || typeof detail !== "object" || !Array.isArray(detail.errors)) return null;
  const found = detail.errors.filter(
    (item): item is OutputConfigFieldError =>
      !!item && typeof item === "object" && typeof item.field === "string" && typeof item.keyword === "string",
  );
  return found.length > 0 ? found : null;
}

/** The rules worded in `schemaForm.errors`; those that read a bound need `limit`. */
const WORDED_RULES: Record<string, boolean> = {
  required: false,
  pattern: false,
  format: false,
  enum: false,
  maximum: true,
  minimum: true,
  exclusiveMaximum: true,
  exclusiveMinimum: true,
  maxLength: true,
  minLength: true,
};

/**
 * Pin schema failures to the form's top-level fields, each worded in the
 * reader's language by `word(key, values)` (a `schemaForm.errors`
 * translator). A failure on a field the form does not show goes to
 * `general`, in the same words after its path.
 */
export function mapOutputConfigErrors(
  errors: OutputConfigFieldError[],
  properties: Record<string, unknown>,
  word: (key: string, values?: Record<string, number>) => string,
): MappedConfigErrors {
  const fields: Record<string, string[]> = {};
  const general: string[] = [];
  for (const error of errors) {
    const needsLimit = WORDED_RULES[error.keyword];
    const text =
      needsLimit === undefined || (needsLimit && typeof error.limit !== "number")
        ? word("invalid")
        : word(
            error.keyword === "format" ? "pattern" : error.keyword,
            needsLimit ? { limit: error.limit! } : undefined,
          );
    const key = error.field.split(".")[0];
    if (key && key in properties) {
      const list = (fields[key] ??= []);
      if (!list.includes(text)) list.push(text);
    } else {
      // A field the form does not draw: name it, as the words alone point nowhere.
      const named = error.field ? `${error.field}: ${text}` : text;
      if (!general.includes(named)) general.push(named);
    }
  }
  return { fields, general };
}
