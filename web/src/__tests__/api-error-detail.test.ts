/**
 * A hub 422 lists its field errors as FastAPI `{loc, msg, type}` entries.
 * Forms pass `error.message` to a toast, so that message must read as words,
 * never as the raw JSON list (FABLE-2745 walk, B2).
 */
import { describe, expect, it } from "vitest";

import { apiErrorFrom, fieldErrorsOf } from "@/lib/api/core";

function response(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const MQTT_422 = {
  detail: [
    {
      loc: ["body", "broker_port"],
      msg: "Input should be less than or equal to 65535",
      type: "less_than_equal",
      ctx: { le: 65535 },
    },
    {
      loc: ["body", "external_url"],
      msg: "Value error, external_url must be an http:// or https:// URL",
      type: "value_error",
    },
  ],
};

describe("apiErrorFrom with a validation list", () => {
  it("joins each entry's message behind its humanized field name", async () => {
    const error = await apiErrorFrom(response(422, MQTT_422));
    expect(error.message).toBe(
      "Broker port: Input should be less than or equal to 65535. External url: external_url must be an http:// or https:// URL.",
    );
  });

  it("never shows the raw JSON", async () => {
    const error = await apiErrorFrom(response(422, MQTT_422));
    expect(error.message).not.toContain('"loc"');
    expect(error.message).not.toContain("[");
  });

  it("names the last field of a nested location", async () => {
    const error = await apiErrorFrom(
      response(422, {
        detail: [{ loc: ["body", "boards", 2, "name"], msg: "name must be a non-empty string", type: "value_error" }],
      }),
    );
    expect(error.message).toBe("Name: name must be a non-empty string.");
  });

  it("keeps the raw list on the error for callers that map fields", async () => {
    const error = await apiErrorFrom(response(422, MQTT_422));
    expect(error.detail).toEqual(MQTT_422.detail);
  });
});

describe("fieldErrorsOf", () => {
  it("maps each entry to the field its location ends in", async () => {
    const error = await apiErrorFrom(response(422, MQTT_422));
    expect(fieldErrorsOf(error)).toEqual({
      broker_port: "Input should be less than or equal to 65535",
      external_url: "external_url must be an http:// or https:// URL",
    });
  });

  it("is empty for an error that is not a validation list", async () => {
    expect(fieldErrorsOf(await apiErrorFrom(response(400, { detail: "Page not found" })))).toEqual({});
    expect(fieldErrorsOf(new Error("offline"))).toEqual({});
  });
});
