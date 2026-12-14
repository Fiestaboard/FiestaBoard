// Templates domain: template variables/functions, validation and
// rendering, plus the Home Assistant entity catalog they draw on.

import type { Canvas, CanvasGeometry, CanvasIssue, CanvasLayerJson } from "./canvas";
import { fetchApi } from "./core";
import type { RenderDiagnostics } from "./formula-debug";
import type { GridSize, LineMetadata } from "./shared";

/** `grid_rows`/`grid_cols` body fields for a panel render (none when absent). */
function gridFields(grid?: GridSize | null): { grid_rows?: number; grid_cols?: number } {
  return grid ? { grid_rows: grid.rows, grid_cols: grid.cols } : {};
}

// Template types
export interface FormattingVariable {
  syntax: string;
  description: string;
}

export interface VariableMetadataEntry {
  description?: string;
  type?: "string" | "number" | "boolean" | "color";
  max_length?: number;
  group?: string;
  preview?: string;
  example?: string;
  /**
   * The manifest's value format, sent only when not plain text: `"markup"`
   * passes through as board markup, `"canvas"` is a pixel canvas content
   * object (a canvas `source`, not text).
   */
  format?: "markup" | "canvas";
}

export interface VariableGroup {
  label: string;
}

export interface TemplateVariables {
  variables: Record<string, string[]>;
  max_lengths: Record<string, number>;
  variable_metadata?: Record<string, Record<string, VariableMetadataEntry>>;
  variable_groups?: Record<string, Record<string, VariableGroup>>;
  colors: Record<string, number>;
  symbols: string[];
  filters: string[];
  formatting: Record<string, FormattingVariable>;
  syntax_examples: Record<string, string>;
  /**
   * Installed integrations that are switched off, with their declared example
   * values (BB-E-12). Not in `variables`: a template reading one shows ???.
   */
  disabled_plugins?: Record<string, { name: string; examples: Record<string, string> }>;
}

export interface HomeAssistantEntity {
  entity_id: string;
  state: string;
  attributes: Record<string, unknown>;
  friendly_name: string;
}

export interface HomeAssistantEntitiesResponse {
  entities: HomeAssistantEntity[];
}

export interface FunctionSignatureEntry {
  category: string;
  signature: string;
  summary: string;
}

export interface FormulaFunctionsResponse {
  functions: Record<string, FunctionSignatureEntry>;
}

export interface TemplateValidationResponse {
  valid: boolean;
  errors: Array<{
    line: number;
    column: number;
    message: string;
  }>;
}

/**
 * One board cell as FiestaUI's `BoardToken` JSON — a rich cell (plan D15).
 * `type: "char"` carries `value`; `type: "color"` carries `code` (numeric,
 * `"63"`–`"71"`). `color` / `background` / `icon` appear only when set.
 */
export interface BoardTokenJson {
  type: "char" | "color";
  value?: string;
  code?: string;
  color?: string;
  background?: string;
  icon?: string;
}

/** Why a board's character set draws a cell differently from how it is written. */
export type CharsetIssueReason = "char" | "case" | "tile" | "icon" | "colorSpan" | "blockSpan";

/** One cell a board's character set cannot draw as written (FiestaUI `CharsetValidationIssue`). */
export interface CharsetIssue {
  row: number;
  col: number;
  token: BoardTokenJson;
  reason: CharsetIssueReason;
  /** What the board draws there instead. */
  fallback: BoardTokenJson;
}

export interface TemplateRenderResponse {
  rendered: string;
  lines: string[];
  line_count: number;
  /**
   * Present only when the request named a `board_id`: that board's character
   * set id, or `null` when it is unknown (a FiestaPanel).
   */
  charset?: string | null;
  /** With `charset`: every cell the board draws differently; `null` when unknown. */
  charset_issues?: CharsetIssue[] | null;
  /**
   * The request's canvases rasterised for its `board_id`, only when that
   * board is a pixel matrix (and canvases were sent). Drawn over the cells.
   */
  layers?: CanvasLayerJson[];
  /** Problems drawing those canvases; present exactly when `layers` is. */
  canvas_issues?: CanvasIssue[];
  /** H5 per-formula values and line report, only when the request asked (`diagnostics`). */
  diagnostics?: RenderDiagnostics | null;
  /**
   * Canvas stage: each canvas's resolved shapes and placement, only when the
   * request asked (`includeGeometry`) and the board drew canvas layers.
   */
  canvas_geometry?: CanvasGeometry[];
  /** The request's `requestSeq`, unchanged; present only when it sent one. Not a page revision. */
  request_seq?: number;
}

export interface TemplateRenderLiveResponse {
  layers?: CanvasLayerJson[];
  canvas_issues?: CanvasIssue[];
  rendered: string;
  lines: string[];
  line_count: number;
  sent_to_board: boolean;
  /** True when the send was skipped because the target board is paused. */
  paused: boolean;
  /**
   * True when the board's silence window kept this render off the board
   * (#1943). The render is still returned so the preview keeps updating.
   */
  silenced: boolean;
  board_id: string | null;
  /** H5 per-formula values and line report, only when the request asked (`diagnostics`). */
  diagnostics?: RenderDiagnostics | null;
}

export const templatesApi = {
  // Templates endpoints
  // `GET /v1/variables` is the merge of `GET /templates/variables` and
  // `GET /plugins/variables/all` (issue #1930). Both sides read the same
  // `registry.get_all_variables()` — `TemplateEngine.get_available_variables`
  // forwards to it — so the merge adds nothing to `variables`/`max_lengths`
  // and the payload here is a strict superset of the old one.
  getTemplateVariables: () => fetchApi<TemplateVariables>("/v1/variables"),
  getFormulaFunctions: () => fetchApi<FormulaFunctionsResponse>("/v1/functions"),
  validateTemplate: (template: string | string[]) =>
    fetchApi<TemplateValidationResponse>("/templates/validate", {
      method: "POST",
      body: JSON.stringify({ template }),
    }),
  // `notesWide`/`notesTall` are what size a `note_array` preview: its grid is
  // 15·notesWide by 3·notesTall, so omitting them made the server render every
  // array as one 3x15 Note and a `{{filled:-}}` line stopped a note short of
  // the board the same page filled correctly when sent (issue #2032). Ignored
  // by the server for `flagship` and `note`.
  //
  // `grid` sizes a `panel` (a FiestaPanel's explicit rows × cols): the server
  // answers 422 for a panel render without it. It is a trailing argument so
  // every existing positional caller keeps working; ignored for other types.
  //
  // `boardId` renders for that board (its extended markup when its output is
  // an LED one) and returns its `charset` / `charset_issues` for the editor's
  // warnings. Trailing and optional, so every existing caller is unchanged.
  //
  // `canvases` previews the page's pixel canvases: their cells blank (or text
  // flows around them) and, for a pixel `boardId`, `layers` + `canvas_issues`.
  renderTemplate: (
    template: string | string[],
    lineMetadata?: LineMetadata[],
    deviceType?: string,
    notesWide?: number,
    notesTall?: number,
    grid?: GridSize | null,
    boardId?: string | null,
    canvases?: Canvas[],
    // H5 (web 2.10): the formula values the page editor's chips show, on the
    // same render as the preview so they never disagree and cost no second call.
    // Canvas stage: `includeGeometry` asks for `canvas_geometry`; `requestSeq`
    // is echoed back as `request_seq` so a superseded answer can be dropped.
    opts?: { diagnostics?: boolean; includeGeometry?: boolean; requestSeq?: number },
  ) =>
    fetchApi<TemplateRenderResponse>("/templates/render", {
      method: "POST",
      body: JSON.stringify({
        template,
        ...(lineMetadata && { line_metadata: lineMetadata }),
        ...(deviceType && { device_type: deviceType }),
        ...(notesWide != null && { notes_wide: notesWide }),
        ...(notesTall != null && { notes_tall: notesTall }),
        ...gridFields(grid),
        ...(boardId && { board_id: boardId }),
        ...(canvases?.length && { canvases }),
        ...(opts?.diagnostics === true && { diagnostics: true }),
        ...(opts?.includeGeometry === true && { include_geometry: true }),
        ...(opts?.requestSeq != null && { request_seq: opts.requestSeq }),
      }),
    }),
  renderTemplateLive: (
    template: string | string[],
    boardId?: string,
    lineMetadata?: LineMetadata[],
    deviceType?: string,
    notesWide?: number,
    notesTall?: number,
    signal?: AbortSignal,
    grid?: GridSize | null,
    // `overrideSilence` writes to the board even while it is silenced (#1943).
    // `diagnostics` (web 2.10): the formula values the chips show, on the same
    // render the board gets, so mirroring still costs one render per edit.
    opts?: { overrideSilence?: boolean; canvases?: Canvas[]; diagnostics?: boolean },
  ) =>
    fetchApi<TemplateRenderLiveResponse>("/templates/render/live", {
      method: "POST",
      body: JSON.stringify({
        template,
        ...(boardId && { board_id: boardId }),
        ...(lineMetadata && { line_metadata: lineMetadata }),
        ...(deviceType && { device_type: deviceType }),
        ...(notesWide != null && { notes_wide: notesWide }),
        ...(notesTall != null && { notes_tall: notesTall }),
        ...gridFields(grid),
        ...(opts?.overrideSilence === true && { override_silence: true }),
        ...(opts?.canvases != null && { canvases: opts.canvases }),
        ...(opts?.diagnostics === true && { diagnostics: true }),
      }),
      signal,
    }),
  // Home Assistant endpoints
  getHomeAssistantEntities: () => fetchApi<HomeAssistantEntitiesResponse>("/home-assistant/entities"),
};
