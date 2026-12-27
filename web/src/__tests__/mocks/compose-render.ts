import { http, HttpResponse } from "msw";

/**
 * `/templates/render` as the hub answers Compose: Compose always asks for
 * `diagnostics`, and the hub then returns its per-line fit report
 * (src/templates/routes.py builds a RenderReport whenever
 * `request.diagnostics` is set). The shared default mock omits the report,
 * which Compose rightly treats as "fit not checked". Each line here fits in
 * one row, as the short messages in these tests do.
 */
export function composeRenderWithReport() {
  return http.post("/api/templates/render", async ({ request }) => {
    const body = (await request.json()) as { template: string | string[]; diagnostics?: boolean };
    const lines = Array.isArray(body.template) ? body.template : body.template.split("\n");
    return HttpResponse.json({
      rendered: lines.join("\n"),
      lines,
      line_count: lines.length,
      ...(body.diagnostics
        ? {
            diagnostics: {
              formulas: [],
              lines: lines.map((line, index) => ({
                line: index + 1,
                first_row: index + 1,
                rows_wanted: 1,
                rows_shown: 1,
                clip: null,
                clip_line: null,
                widest: line.length,
                cut: false,
                hidden: [],
              })),
            },
          }
        : {}),
    });
  });
}
