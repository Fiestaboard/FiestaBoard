"use client";

import {
  Box,
  Button,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Flex,
  Grid,
  Input,
  Label,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Stack,
  Switch,
  Text,
  Textarea,
} from "@fiestaboard/ui";
import { Spinner } from "@fiestaboard/ui/components/feedback/spinner";
import { SecretInput } from "@fiestaboard/ui/components/forms/secret-input";
import { AlertCircle, ChevronDown, ChevronRight, MapPin, Plus, Trash2 } from "lucide-react";
import React, { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";

import { TimezonePicker } from "@/components/ui/timezone-picker";
import { useDepsChanged } from "@/hooks/use-deps-changed";
import { useTranslations } from "@/i18n/translations";
import { type BoardFacts, isVisible } from "@/lib/visible-when";

import { DevicePickerField, ModeCardsField, TileGridField } from "./board-widgets";
import { FieldScopeContext, SchemaFormPluginContext, useBoardScreen, useFieldScope } from "./field-context";
import { isJsonPathMapper, JsonPathMapperField, type JsonPathMapperUiOptions } from "./json-path-mapper-field";
import { PagePickerField } from "./page-picker-field";
import { RemoteOptionsField, type RemoteOptionsUiOptions } from "./remote-options-field";
import { SECTION_LABEL_CLASS } from "./section-label";

// JSON Schema types (simplified for our use case)
interface SchemaProperty {
  type: "string" | "number" | "integer" | "boolean" | "array" | "object";
  title?: string;
  description?: string;
  default?: unknown;
  /**
   * Normally a JSON Schema `enum` array, but plugin manifests are
   * user-authored JSON: a bare string or an `{ values: [...] }` wrapper both
   * turn up in the wild, and StringField normalizes all three. Typed to match
   * what the runtime actually handles rather than the well-formed case only.
   */
  enum?: unknown[] | string | Record<string, unknown>;
  enumNames?: string[];
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  items?: SchemaProperty;
  properties?: Record<string, SchemaProperty>;
  required?: string[];
  /** A credential (output settings): rendered as a secret input, masked as "***" once saved. */
  secret?: boolean;
  "ui:widget"?: string;
  "ui:placeholder"?: string;
  "ui:options"?: RemoteOptionsUiOptions & JsonPathMapperUiOptions & BoardWidgetUiOptions;
  /** Show the field only when its siblings match (src/plugins/settings_ui.py; `@/lib/visible-when`). */
  "ui:visible_when"?: unknown;
}

/** `ui:options` of the core board-setup widgets (mode-cards, tile-grid, device-picker). */
interface BoardWidgetUiOptions {
  cards?: { value: string; title?: string; description?: string }[];
  rows_field?: string;
  cols_field?: string;
  /** `"board"`: a tile-grid sized by the board's own tile layout. */
  layout?: string;
  /** Declared actions run on one tile from its dialog. */
  item_actions?: string[];
  /** Item properties that together should not repeat across tiles. */
  unique_fields?: string[];
  action?: string;
  value_key?: string;
  label_key?: string;
}

/** A root `ui:sections` entry: a titled group of properties, optionally collapsible. */
interface SchemaSection {
  id: string;
  title: string;
  description?: string;
  fields: string[];
  collapsible?: boolean;
  collapsed?: boolean;
}

interface JSONSchema {
  type: "object";
  properties: Record<string, SchemaProperty>;
  required?: string[];
  "ui:sections"?: SchemaSection[];
}

function isEmptyValue(value: unknown): boolean {
  return value === undefined || value === null || value === "" || (Array.isArray(value) && value.length === 0);
}

/** The properties of an object that are visible for its current *values* (and the board's *facts*). */
function visibleEntries(
  properties: Record<string, SchemaProperty> | undefined,
  values: Record<string, unknown> | null | undefined,
  facts?: BoardFacts,
): [string, SchemaProperty][] {
  const props = properties ?? {};
  return Object.entries(props).filter(([, prop]) =>
    isVisible(prop["ui:visible_when"], values ?? {}, props as Record<string, unknown>, facts),
  );
}

/**
 * Narrow an untyped `settings_schema` blob (it arrives as raw manifest JSON
 * over the wire) to the subset this form reads. Only checked to the depth the
 * renderer relies on — individual field shapes are already handled
 * defensively by each widget.
 */
export function asJSONSchema(value: Record<string, unknown> | undefined | null): JSONSchema {
  const properties = value?.properties;
  const required = value?.required;
  const sections = value?.["ui:sections"];
  return {
    type: "object",
    properties:
      properties && typeof properties === "object" && !Array.isArray(properties)
        ? (properties as Record<string, SchemaProperty>)
        : {},
    required: Array.isArray(required) ? required.filter((name): name is string => typeof name === "string") : undefined,
    "ui:sections": Array.isArray(sections)
      ? (sections as SchemaSection[]).filter(
          (s) => s && typeof s === "object" && typeof s.id === "string" && Array.isArray(s.fields),
        )
      : undefined,
  };
}

/** Property name → its display title (falling back to the raw key). */
function titlesOf(properties: Record<string, SchemaProperty> | undefined): Record<string, string> {
  const titles: Record<string, string> = {};
  for (const [key, propSchema] of Object.entries(properties ?? {})) {
    titles[key] = propSchema.title || key;
  }
  return titles;
}

interface SchemaFormProps {
  schema: JSONSchema;
  values: Record<string, unknown>;
  onChange: (values: Record<string, unknown>) => void;
  disabled?: boolean;
  className?: string;
  /**
   * Id of the plugin whose settings are being edited. Optional so existing
   * call sites keep working; `remote-options` fields need it to know which
   * plugin to ask for a catalog and degrade to a disabled control without it.
   */
  pluginId?: string;
  /**
   * Prefix for every field's element id. A page that renders several forms
   * at once (one per board in Settings → Hardware) passes a distinct one so
   * each label still points at its own input.
   */
  idPrefix?: string;
  /**
   * Say on each required field still empty that it is needed (read with its
   * input), instead of the host listing what is missing somewhere else.
   */
  requiredHints?: boolean;
  /**
   * Messages the hub rejected the last save with, by field key. Each shows
   * under its field, is read with its input and marks it invalid.
   */
  errors?: Record<string, string[]>;
}

// Individual field components
interface FieldProps {
  name: string;
  property: SchemaProperty;
  value: unknown;
  /**
   * Commit this field's value, optionally together with a patch of *sibling*
   * properties in the same object.
   *
   * Only `remote-options` with `ui:options.labels_field` uses the second
   * argument, and it has to exist because the two writes are one edit:
   * removing a chosen row changes the array *and* drops that row's display
   * name. Two separate `onChange` calls in one handler would both be computed
   * from the same pre-edit object, so the second would silently undo the
   * first. Every other field ignores the argument and nothing changes for it.
   */
  onChange: (value: unknown, siblings?: Record<string, unknown>) => void;
  required?: boolean;
  disabled?: boolean;
  /** Ids of the field's hint lines (its "Required" line), read with its input. */
  describedBy?: string;
  /** The hub rejected this field's value on the last save. */
  invalid?: boolean;
}

interface EnumSelectFieldProps {
  name: string;
  property: SchemaProperty;
  enumArray: string[];
  allOptions: string[];
  selectValue: string;
  capitalizeDisplay: (str: string) => string;
  onChange: (value: unknown) => void;
  disabled?: boolean;
}

function EnumSelectField({
  name,
  property,
  enumArray,
  allOptions,
  selectValue,
  capitalizeDisplay,
  onChange,
  disabled,
}: EnumSelectFieldProps) {
  const enumNames = property.enumNames;
  const selectItems = React.useMemo(() => {
    return allOptions.map((option, idx) => {
      const itemKey = `${name}-option-${idx}-${option}`;
      // Look up custom label from enumNames if provided. Use the
      // original enum index (not the deduped one) so labels stay
      // aligned with their values.
      let displayLabel = capitalizeDisplay(option);
      if (enumNames && Array.isArray(enumNames)) {
        const originalIdx = enumArray.indexOf(option);
        if (originalIdx >= 0 && enumNames[originalIdx]) {
          displayLabel = enumNames[originalIdx];
        }
      }
      return (
        <SelectItem key={itemKey} value={option}>
          {displayLabel}
        </SelectItem>
      );
    });
  }, [name, allOptions, enumNames, enumArray, capitalizeDisplay]);

  // Stable onChange handler to prevent re-renders
  const handleValueChange = React.useCallback(
    (newValue: string) => {
      onChange(newValue);
    },
    [onChange],
  );

  return (
    <Select value={selectValue} onValueChange={handleValueChange} disabled={disabled} modal={false}>
      <SelectTrigger id={name}>
        <SelectValue placeholder={property["ui:placeholder"] || `Select ${property.title || name}`} />
      </SelectTrigger>
      <SelectContent className="max-h-[300px] z-[120]" disableHeightConstraint={allOptions.length > 1}>
        {selectItems}
      </SelectContent>
    </Select>
  );
}

function StringField({ name, property, value, onChange, required, disabled, describedBy, invalid }: FieldProps) {
  const [_timezoneValid, setTimezoneValid] = useState(true);
  const isPassword = property["ui:widget"] === "password" || property.secret === true;
  const isTextarea = property["ui:widget"] === "textarea";
  const isTimezone = property["ui:widget"] === "timezone";
  const isPagePicker = property["ui:widget"] === "page-picker";

  if (property.enum) {
    // Normalize enum to array of strings - handle all possible formats
    let enumArray: string[] = [];

    // Handle array format
    if (Array.isArray(property.enum)) {
      enumArray = property.enum
        .map((opt) => {
          if (opt === null || opt === undefined) return "";
          return String(opt).trim();
        })
        .filter((opt) => opt.length > 0);
    }
    // Handle single string (shouldn't happen but be defensive)
    else if (typeof property.enum === "string") {
      enumArray = [property.enum.trim()].filter((opt) => opt.length > 0);
    }
    // Handle object with array property (defensive)
    else if (typeof property.enum === "object" && property.enum !== null) {
      const enumObj = property.enum as Record<string, unknown>;
      if (Array.isArray(enumObj.values)) {
        enumArray = enumObj.values.map((opt: unknown) => String(opt).trim()).filter((opt) => opt.length > 0);
      }
    }

    if (enumArray.length > 0) {
      // Use default value if value is undefined, or ensure value matches an enum option
      const defaultValue = property.default !== undefined ? String(property.default) : enumArray[0];
      const currentValue = value !== undefined && value !== null ? String(value) : defaultValue;
      // Ensure value matches one of the enum options, fallback to default or first option
      const selectValue =
        currentValue && enumArray.includes(currentValue)
          ? currentValue
          : defaultValue && enumArray.includes(defaultValue)
            ? defaultValue
            : enumArray[0];

      // Ensure we have all enum options - remove duplicates
      const allOptions = [...new Set(enumArray)];

      // Helper to capitalize first letter for display
      const capitalizeDisplay = (str: string): string => {
        if (!str) return str;
        return str.charAt(0).toUpperCase() + str.slice(1);
      };

      // Render all enum options
      return (
        <EnumSelectField
          name={name}
          property={property}
          enumArray={enumArray}
          allOptions={allOptions}
          selectValue={selectValue}
          capitalizeDisplay={capitalizeDisplay}
          onChange={onChange}
          disabled={disabled}
        />
      );
    }
  }

  if (isTextarea) {
    return (
      <Textarea
        id={name}
        value={String(value || "")}
        onChange={(e: React.ChangeEvent<HTMLTextAreaElement>) => onChange(e.target.value)}
        placeholder={property["ui:placeholder"] || property.description}
        disabled={disabled}
        required={required}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        className="min-h-[80px]"
      />
    );
  }

  if (isTimezone) {
    return (
      <TimezonePicker
        id={name}
        value={String(value || "")}
        onChange={onChange}
        disabled={disabled}
        onValidationChange={setTimezoneValid}
      />
    );
  }

  if (isPagePicker) {
    return <PagePickerField id={name} value={String(value || "")} onChange={onChange} disabled={disabled} />;
  }

  if (isPassword) {
    return (
      <SecretField
        name={name}
        property={property}
        value={value}
        onChange={onChange}
        required={required}
        disabled={disabled}
        describedBy={describedBy}
      />
    );
  }

  return (
    <Input
      id={name}
      type="text"
      value={String(value || "")}
      // An emptied field is absent, as NumberField's: "" would fail an
      // optional field's `pattern`/`format` (a Pixoo's MAC address) with a 400.
      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
        onChange(e.target.value === "" ? undefined : e.target.value)
      }
      placeholder={property["ui:placeholder"] || property.description}
      disabled={disabled}
      required={required}
      aria-describedby={describedBy}
      aria-invalid={invalid || undefined}
    />
  );
}

/**
 * A credential. A saved one reads back masked (`"***"`): the input shows
 * empty with a "saved" placeholder and cannot be revealed (there is nothing
 * to reveal), typing replaces it, and clearing what was typed puts the
 * saved one back — so the form never sends an empty string for a key the
 * user only looked at, and never sends three asterisks as a new key.
 */
function SecretField({ name, property, value, onChange, required, disabled, describedBy }: FieldProps) {
  const t = useTranslations("schemaForm");
  const [wasSaved] = useState(value === MASKED_SECRET);
  const masked = value === MASKED_SECRET;
  return (
    <SecretInput
      id={name}
      value={masked ? "" : String(value || "")}
      onChange={(e: React.ChangeEvent<HTMLInputElement>) =>
        onChange(e.target.value === "" && wasSaved ? MASKED_SECRET : e.target.value)
      }
      placeholder={masked ? t("secretSaved") : property["ui:placeholder"] || property.description}
      revealDisabled={masked}
      disabled={disabled}
      required={required && !masked}
      aria-describedby={describedBy}
      showLabel={t("showSecret")}
      hideLabel={t("hideSecret")}
    />
  );
}

/** What the API answers for a secret that is set. */
const MASKED_SECRET = "***";

interface NumberFieldProps extends FieldProps {
  /** Returns false when the answer was not applied (no success notice then). */
  onLocationRequest?: (lat: number, lon: number) => boolean | void;
  showLocationButton?: boolean;
  isLocationLoading?: boolean;
}

function NumberEnumField({ name, property, value, onChange, disabled }: FieldProps) {
  const rawEnum = property.enum as unknown[];
  const numericEnum = rawEnum.map((opt) => Number(opt)).filter((n) => Number.isFinite(n));
  const enumNames = property.enumNames;
  const defaultNum =
    property.default !== undefined && Number.isFinite(Number(property.default))
      ? Number(property.default)
      : numericEnum[0];
  const currentNum =
    value !== undefined && value !== null && Number.isFinite(Number(value)) ? Number(value) : defaultNum;
  const selectValue = numericEnum.includes(currentNum) ? String(currentNum) : String(defaultNum);
  return (
    <Select value={selectValue} onValueChange={(v) => onChange(Number(v))} disabled={disabled} modal={false}>
      <SelectTrigger id={name}>
        <SelectValue placeholder={property["ui:placeholder"] || `Select ${property.title || name}`} />
      </SelectTrigger>
      <SelectContent className="max-h-[300px] z-[120]">
        {numericEnum.map((option, idx) => (
          <SelectItem key={`${name}-num-${idx}-${option}`} value={String(option)}>
            {enumNames && enumNames[idx] ? enumNames[idx] : String(option)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function NumberField(props: NumberFieldProps) {
  const {
    name,
    property,
    value,
    onChange,
    required,
    disabled,
    describedBy,
    invalid,
    onLocationRequest,
    showLocationButton,
    isLocationLoading,
  } = props;
  const t = useTranslations("schemaForm");
  const [isGettingLocation, setIsGettingLocation] = useState(false);

  // Numeric enum → Select. Honors optional enumNames for friendly labels
  // (e.g. {enum: [0, 5], enumNames: ["Until next page", "5 min"]}).
  // Delegated to a sub-component so the hook order is stable when a field
  // switches between enum and free-number variants.
  const hasNumericEnum =
    property.enum && Array.isArray(property.enum) && property.enum.some((opt) => Number.isFinite(Number(opt)));

  // Local text buffer so the user can freely edit the field (delete the
  // existing value, paste a new one, type intermediate states like "-" or
  // "1.") without each keystroke being parsed/validated and snapping the
  // input back to a previous or default value. We only commit a parsed
  // numeric value upstream when the input is in a valid intermediate state
  // (or empty), and we finalize/validate on blur.
  const [text, setText] = useState<string>(value !== undefined && value !== null ? String(value) : "");
  const [isFocused, setIsFocused] = useState(false);

  // Keep the local text in sync with external value changes (e.g. the
  // "use my location" button) when the user is not actively editing. Done
  // during render so the new value is in the first commit rather than
  // replacing the old one a render later
  // (react-hooks/set-state-in-effect, issue #1568).
  if (useDepsChanged([value, isFocused]) && !isFocused) {
    setText(value !== undefined && value !== null ? String(value) : "");
  }

  if (hasNumericEnum) {
    return <NumberEnumField {...props} />;
  }

  // Helper function to get user-friendly error message
  const getErrorMessage = (error: GeolocationPositionError | null | undefined): string => {
    if (!error) {
      return t("geoErrorGeneric");
    }

    const errorCode = error.code;
    let message = t("geoErrorPrefix") + " ";

    if (errorCode === 1) {
      message += t("geoErrorPermissionDenied");
    } else if (errorCode === 2) {
      const isMacOS = navigator.platform.toUpperCase().indexOf("MAC") >= 0;
      if (isMacOS) {
        message += t("geoErrorUnavailableMac");
      } else {
        message += t("geoErrorUnavailableGeneric");
      }
    } else if (errorCode === 3) {
      message += t("geoErrorTimeout");
    } else {
      message += t("geoErrorOther");
    }

    return message;
  };

  const handleLocationClick = async () => {
    // Check if we're on HTTPS or localhost (required for Safari)
    const isSecure =
      window.location.protocol === "https:" ||
      window.location.hostname === "localhost" ||
      window.location.hostname === "127.0.0.1";
    if (!isSecure) {
      toast.error(t("geoRequiresHttps"));
      return;
    }

    if (!navigator.geolocation) {
      toast.error(t("geoNotSupported"));
      return;
    }

    if (!onLocationRequest) {
      toast.error(t("geoNoCallback"));
      return;
    }

    setIsGettingLocation(true);

    // Use native geolocation API directly for better control
    navigator.geolocation.getCurrentPosition(
      (position) => {
        setIsGettingLocation(false);
        if (onLocationRequest && position.coords) {
          const applied = onLocationRequest(position.coords.latitude, position.coords.longitude);
          if (applied !== false) toast.success(t("geoSuccess"));
        }
      },
      (error: GeolocationPositionError) => {
        // Safari-compatible error handling - try multiple ways to access error code
        let errorCode: number | undefined;

        // Try direct access first
        try {
          errorCode = error.code;
        } catch {
          // If direct access fails, try alternative methods
          try {
            const err = error as Record<string, unknown> & {
              code?: number;
              message?: string;
              PERMISSION_DENIED?: number;
              POSITION_UNAVAILABLE?: number;
              TIMEOUT?: number;
            };
            if (typeof err === "object" && err !== null) {
              // Try accessing code property
              errorCode = err.code;
              // If that doesn't work, try PERMISSION_DENIED, POSITION_UNAVAILABLE, TIMEOUT constants
              if (errorCode === undefined) {
                if (err.PERMISSION_DENIED === 1 || err.message?.toLowerCase().includes("permission")) {
                  errorCode = 1;
                } else if (err.POSITION_UNAVAILABLE === 2 || err.message?.toLowerCase().includes("unavailable")) {
                  errorCode = 2;
                } else if (err.TIMEOUT === 3 || err.message?.toLowerCase().includes("timeout")) {
                  errorCode = 3;
                }
              }
            }
          } catch (e2) {
            // If all else fails, we'll use a generic message
            console.error("Could not extract error code:", e2);
          }
        }

        console.error("Geolocation error - code:", errorCode, "error object:", error);
        setIsGettingLocation(false);

        // Create a proper error object with the code we extracted
        const errorWithCode =
          errorCode !== undefined ? ({ ...error, code: errorCode } as GeolocationPositionError) : error;

        toast.error(getErrorMessage(errorWithCode));
      },
      {
        enableHighAccuracy: false,
        timeout: 15000, // Increased timeout for Safari
        maximumAge: 300000, // 5 minutes - Safari works better with cached positions
      },
    );
  };

  return (
    <Box className="relative">
      <Input
        id={name}
        type="number"
        value={text}
        onFocus={() => setIsFocused(true)}
        onChange={(e: React.ChangeEvent<HTMLInputElement>) => {
          const val = e.target.value;
          setText(val);
          // Don't commit intermediate / non-numeric states upstream while
          // the user is typing. The displayed value (the local buffer)
          // still reflects exactly what they typed; we just defer parsing
          // until the value is unambiguously a number or empty.
          if (val === "") {
            onChange(undefined);
            return;
          }
          const parsed = property.type === "integer" ? parseInt(val, 10) : parseFloat(val);
          if (!Number.isNaN(parsed) && /^-?\d+(\.\d+)?$/.test(val)) {
            onChange(parsed);
          }
        }}
        onBlur={() => {
          setIsFocused(false);
          // Finalize on blur: empty -> undefined, otherwise parse and snap
          // the displayed text to the canonical numeric form. Invalid
          // partial input (e.g. just "-") is treated as cleared.
          if (text === "") {
            onChange(undefined);
            return;
          }
          const parsed = property.type === "integer" ? parseInt(text, 10) : parseFloat(text);
          if (Number.isNaN(parsed)) {
            onChange(undefined);
            setText("");
          } else {
            onChange(parsed);
            setText(String(parsed));
          }
        }}
        placeholder={property["ui:placeholder"] || property.description}
        min={property.minimum}
        max={property.maximum}
        disabled={disabled}
        required={required}
        aria-describedby={describedBy}
        aria-invalid={invalid || undefined}
        className={showLocationButton ? "pr-10" : undefined}
      />
      {showLocationButton && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="absolute right-0 top-0 h-full px-3 py-2 hover:bg-transparent"
          onClick={handleLocationClick}
          disabled={disabled || isGettingLocation || (isLocationLoading ?? false)}
          tabIndex={-1}
          title={t("useMyCurrentLocation")}
        >
          {isGettingLocation || isLocationLoading ? (
            <Spinner label={null} className="h-4 w-4 text-muted-foreground" />
          ) : (
            <MapPin className="h-4 w-4 text-muted-foreground" />
          )}
        </Button>
      )}
    </Box>
  );
}

function BooleanField({ name, value, onChange, disabled, describedBy, invalid }: FieldProps) {
  return (
    <Switch
      id={name}
      checked={Boolean(value)}
      onCheckedChange={onChange}
      disabled={disabled}
      aria-describedby={describedBy}
      aria-invalid={invalid || undefined}
    />
  );
}

interface ArrayFieldProps extends FieldProps {
  itemSchema: SchemaProperty;
}

function ArrayField({ name, property, value, onChange, disabled, itemSchema, describedBy, invalid }: ArrayFieldProps) {
  const t = useTranslations("schemaForm");
  const { root } = useFieldScope();
  const { facts } = useBoardScreen();
  const rawItems = Array.isArray(value) ? value : [];

  // Track items with stable IDs so React doesn't reuse component instances
  // when items are added or removed — index-based keys cause Radix UI portal
  // cleanup to call removeChild on a detached node.
  //
  // `nextId` seeds from the initial item count rather than 0 so IDs assigned
  // later (handleAdd, the resync effect) never collide with the initial
  // index-based IDs below. The initial `keyed` state uses plain array
  // indices instead of `nextId.current++` because reading a ref's value
  // during render (even inside a useState lazy initializer, which runs
  // during the render phase) is unsound under Strict Mode / concurrent
  // rendering — refs must only be read in effects or event handlers.
  const nextId = useRef(rawItems.length);
  const [keyed, setKeyed] = useState<{ id: number; value: unknown }[]>(() =>
    rawItems.map((v, i) => ({ id: i, value: v })),
  );

  // Keep keyed list in sync when the parent value changes from outside
  // (e.g. initial load or external reset), but only when the item count changes
  // so we don't thrash the IDs on every keystroke.
  useEffect(() => {
    if (rawItems.length !== keyed.length) {
      setKeyed(rawItems.map((v) => ({ id: nextId.current++, value: v })));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawItems.length]);

  const handleAdd = () => {
    let defaultValue: unknown;
    if (itemSchema.type === "object") {
      // Seed every enum-typed property — required or not — with the value its
      // Select will display: the declared `default` when there is one, else the
      // first allowed value. Both render paths resolve the shown option that
      // way, so seeding anything else would persist something other than what
      // the user sees. The presence check must stay `!== undefined` so a
      // legitimate falsy default such as `0` or `""` is honoured.
      const seeded: Record<string, unknown> = {};
      for (const [key, propSchema] of Object.entries(itemSchema.properties ?? {})) {
        if (Array.isArray(propSchema.enum) && propSchema.enum.length > 0) {
          seeded[key] = propSchema.default !== undefined ? propSchema.default : propSchema.enum[0];
        }
      }
      defaultValue = seeded;
    } else if (itemSchema.type === "string") {
      defaultValue = "";
    } else if (itemSchema.type === "number" || itemSchema.type === "integer") {
      defaultValue = 0;
    } else if (itemSchema.type === "boolean") {
      defaultValue = false;
    } else {
      defaultValue = null;
    }
    const newEntry = { id: nextId.current++, value: defaultValue };
    const next = [...keyed, newEntry];
    setKeyed(next);
    onChange(next.map((k) => k.value));
  };

  const handleRemove = (index: number) => {
    const next = keyed.filter((_, i) => i !== index);
    setKeyed(next);
    onChange(next.map((k) => k.value));
  };

  const handleItemChange = (index: number, newValue: unknown) => {
    const next = keyed.map((k, i) => (i === index ? { ...k, value: newValue } : k));
    setKeyed(next);
    onChange(next.map((k) => k.value));
  };

  const listLabel = property.title || name;
  const canAdd = !property.maxItems || keyed.length < property.maxItems;
  const canRemove = !property.minItems || keyed.length > property.minItems;

  return (
    <Stack gap="3">
      {keyed.map(({ id, value: item }, index) => (
        <Flex key={id} gap="2">
          <Box className="flex-1">
            {itemSchema.type === "object" && itemSchema.properties ? (
              // A field inside an array item names its siblings *within that
              // item*, so the item — not the whole config — is its scope.
              <FieldScopeContext.Provider
                value={{
                  scope: (item as Record<string, unknown>) ?? {},
                  root,
                  titles: titlesOf(itemSchema.properties),
                }}
              >
                <Grid gap="3" className="p-3 border rounded-lg bg-muted/30">
                  {visibleEntries(itemSchema.properties, item as Record<string, unknown>, facts).map(
                    ([key, propSchema]) => (
                      <Grid key={key} gap="1.5">
                        <Label htmlFor={`${name}-${index}-${key}`} className="text-xs">
                          {propSchema.title || key}
                        </Label>
                        <FormField
                          name={`${name}-${index}-${key}`}
                          property={propSchema}
                          value={(item as Record<string, unknown>)?.[key]}
                          onChange={(val, siblings) => {
                            const newItem = { ...(item as Record<string, unknown>), ...siblings, [key]: val };
                            handleItemChange(index, newItem);
                          }}
                          disabled={disabled}
                          onLocationRequest={undefined}
                          showLocationButton={false}
                          isLocationLoading={false}
                        />
                      </Grid>
                    ),
                  )}
                </Grid>
              </FieldScopeContext.Provider>
            ) : (
              <>
                {/* Each item is "<list> <n>" to a screen reader; the list's
                    visible title already labels the group (BB-C-19). */}
                <Label htmlFor={`${name}-${index}`} className="sr-only">
                  {t("itemLabel", { label: listLabel, number: index + 1 })}
                </Label>
                <FormField
                  name={`${name}-${index}`}
                  property={itemSchema}
                  value={item}
                  // A list keeps its emptied item as "" — never a hole (null) in the array.
                  onChange={(val) =>
                    handleItemChange(index, val === undefined && itemSchema.type === "string" ? "" : val)
                  }
                  disabled={disabled}
                  describedBy={describedBy}
                  invalid={invalid}
                />
              </>
            )}
          </Box>
          {canRemove && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => handleRemove(index)}
              disabled={disabled}
              className="h-9 w-9 text-destructive hover:text-destructive"
              aria-label={t("removeItemLabel", { label: listLabel, number: index + 1 })}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </Flex>
      ))}

      {canAdd && (
        <Button type="button" variant="outline" size="sm" onClick={handleAdd} disabled={disabled} className="w-full">
          <Plus className="h-4 w-4 mr-2" />
          {t("addItemLabel", { label: listLabel })}
        </Button>
      )}
    </Stack>
  );
}

interface FormFieldProps extends FieldProps {
  /** The property's own key (`name` is its DOM id, prefixed). */
  fieldKey?: string;
  /** Returns false when the answer was not applied (no success notice then). */
  onLocationRequest?: (lat: number, lon: number) => boolean | void;
  showLocationButton?: boolean;
  isLocationLoading?: boolean;
  allValues?: Record<string, unknown>;
}

function FormField({
  name,
  property,
  value,
  onChange,
  required,
  disabled,
  describedBy,
  invalid,
  fieldKey,
  onLocationRequest,
  showLocationButton,
  isLocationLoading,
  allValues,
}: FormFieldProps) {
  const t = useTranslations("schemaForm");
  const { root } = useFieldScope();
  const { facts, layout } = useBoardScreen();

  // The generic remote-options widget serves every declared type — a scalar
  // field is single-select, an array field with `ui:options.multiple` is
  // multi-select — so it is dispatched ahead of the per-type switch. There is
  // deliberately only one widget name for this capability.
  if (property["ui:widget"] === "remote-options") {
    return <RemoteOptionsField name={name} property={property} value={value} onChange={onChange} disabled={disabled} />;
  }

  // The core board-setup widgets (plan D13), a closed set.
  const options = property["ui:options"];
  if (property["ui:widget"] === "mode-cards" && Array.isArray(property.enum) && property.enum.length > 0) {
    return (
      <ModeCardsField
        name={name}
        label={property.title || name}
        options={property.enum}
        cards={options?.cards}
        enumNames={property.enumNames}
        value={value}
        defaultValue={property.default}
        onChange={onChange}
        disabled={disabled}
      />
    );
  }
  if (property["ui:widget"] === "device-picker") {
    return (
      <DevicePickerField
        name={name}
        label={property.title || name}
        value={value}
        onChange={onChange}
        placeholder={property["ui:placeholder"] || property.description}
        action={options?.action}
        valueKey={options?.value_key}
        labelKey={options?.label_key}
        field={fieldKey}
        describedBy={describedBy}
        disabled={disabled}
        required={required}
      />
    );
  }
  if (property["ui:widget"] === "tile-grid" && property.items?.properties) {
    const tileProperties = Object.fromEntries(
      Object.entries(property.items.properties).filter(([key]) => key !== "row" && key !== "col"),
    );
    const tileRequired = property.items.required ?? [];
    const byBoard = options?.layout === "board";
    return (
      <TileGridField
        name={name}
        label={property.title || name}
        value={value}
        onChange={onChange}
        rows={byBoard ? (layout?.rows ?? 1) : Number(root[options?.rows_field ?? ""] ?? 1) || 1}
        cols={byBoard ? (layout?.cols ?? 1) : Number(root[options?.cols_field ?? ""] ?? 1) || 1}
        itemProperties={tileProperties}
        itemRequired={tileRequired}
        itemActions={options?.item_actions ?? []}
        uniqueFields={options?.unique_fields ?? []}
        disabled={disabled}
        renderActionInput={(action, inputSchema, input, onInput) => (
          <SchemaForm
            schema={asJSONSchema(inputSchema)}
            values={input}
            onChange={onInput}
            idPrefix={`${name}-tile-action-${action.id}-`}
          />
        )}
        renderTileFields={(tile, onTileChange) => (
          <FieldScopeContext.Provider value={{ scope: tile, root, titles: titlesOf(tileProperties) }}>
            {visibleEntries(tileProperties, tile, facts).map(([key, propSchema]) => (
              <Grid key={key} gap="1.5">
                <Label htmlFor={`${name}-tile-${key}`}>
                  {propSchema.title || key}
                  {tileRequired.includes(key) && (
                    <Text as="span" tone="destructive" className="ml-1">
                      *
                    </Text>
                  )}
                </Label>
                <FormField
                  name={`${name}-tile-${key}`}
                  fieldKey={key}
                  property={propSchema}
                  value={tile[key]}
                  onChange={(val, siblings) => onTileChange({ ...tile, ...siblings, [key]: val })}
                  required={tileRequired.includes(key)}
                  disabled={disabled}
                />
                {propSchema.description && (
                  <Text size="xs" tone="muted">
                    {propSchema.description}
                  </Text>
                )}
              </Grid>
            ))}
          </FieldScopeContext.Provider>
        )}
      />
    );
  }

  switch (property.type) {
    case "string":
      return (
        <StringField
          name={name}
          property={property}
          value={value}
          onChange={onChange}
          required={required}
          disabled={disabled}
          describedBy={describedBy}
          invalid={invalid}
        />
      );
    case "number":
    case "integer":
      return (
        <NumberField
          name={name}
          property={property}
          value={value}
          onChange={onChange}
          required={required}
          disabled={disabled}
          describedBy={describedBy}
          invalid={invalid}
          onLocationRequest={onLocationRequest}
          showLocationButton={showLocationButton}
          isLocationLoading={isLocationLoading}
        />
      );
    case "boolean":
      return (
        <BooleanField
          name={name}
          property={property}
          value={value}
          onChange={onChange}
          required={required}
          disabled={disabled}
          describedBy={describedBy}
          invalid={invalid}
        />
      );
    case "array":
      if (isJsonPathMapper(property["ui:widget"]) && property.items) {
        return (
          <JsonPathMapperField
            property={property}
            value={value}
            onChange={onChange}
            disabled={disabled}
            allValues={allValues || {}}
          />
        );
      }
      if (property.items) {
        return (
          <ArrayField
            name={name}
            property={property}
            value={value}
            onChange={onChange}
            required={required}
            disabled={disabled}
            describedBy={describedBy}
            invalid={invalid}
            itemSchema={property.items}
          />
        );
      }
      return <Text tone="muted">{t("arrayTypeNoItems")}</Text>;
    case "object":
      if (property.properties) {
        return (
          // Same rule as an array item: a field in a nested object names its
          // siblings inside that object, so that object is its scope.
          <FieldScopeContext.Provider
            value={{
              scope: (value as Record<string, unknown>) ?? {},
              root,
              titles: titlesOf(property.properties),
            }}
          >
            <Grid gap="4" className="p-4 border rounded-lg">
              {visibleEntries(property.properties, value as Record<string, unknown>, facts).map(([key, propSchema]) => (
                <Grid key={key} gap="1.5">
                  <Label htmlFor={`${name}-${key}`}>
                    {propSchema.title || key}
                    {property.required?.includes(key) && (
                      <Text as="span" tone="destructive" className="ml-1">
                        *
                      </Text>
                    )}
                  </Label>
                  <FormField
                    name={`${name}-${key}`}
                    property={propSchema}
                    value={(value as Record<string, unknown>)?.[key]}
                    onChange={(val, siblings) => {
                      const newValue = { ...(value as Record<string, unknown>), ...siblings, [key]: val };
                      onChange(newValue);
                    }}
                    required={property.required?.includes(key)}
                    disabled={disabled}
                    onLocationRequest={undefined}
                    showLocationButton={false}
                    isLocationLoading={false}
                  />
                  {propSchema.description && (
                    <Text size="xs" tone="muted">
                      {propSchema.description}
                    </Text>
                  )}
                </Grid>
              ))}
            </Grid>
          </FieldScopeContext.Provider>
        );
      }
      return <Text tone="muted">{t("objectTypeNoProperties")}</Text>;
    default:
      return <Text tone="muted">{t("unknownType", { type: property.type })}</Text>;
  }
}

/**
 * SchemaForm - Renders a form from a JSON Schema
 *
 * This component takes a JSON Schema and renders appropriate form fields
 * for each property. It supports:
 * - String fields (text, password, select, textarea)
 * - Number/Integer fields
 * - Boolean fields (switches)
 * - Array fields (add/remove items)
 * - Nested object fields
 */
export function SchemaForm({
  schema,
  values,
  onChange,
  disabled,
  className,
  pluginId,
  idPrefix = "",
  requiredHints = false,
  errors,
}: SchemaFormProps) {
  const t = useTranslations("schemaForm");
  const { facts } = useBoardScreen();
  // Top-level fields resolve `depends_on` against the whole config: at this
  // depth the sibling scope and the root are the same object.
  const rootScope = React.useMemo(
    () => ({ scope: values, root: values, titles: titlesOf(schema.properties) }),
    [values, schema.properties],
  );
  const handleFieldChange = useCallback(
    (fieldName: string, fieldValue: unknown, siblings?: Record<string, unknown>) => {
      onChange({ ...values, ...siblings, [fieldName]: fieldValue });
    },
    [values, onChange],
  );

  // Check if both latitude and longitude fields exist
  const hasLatitude = schema.properties?.latitude !== undefined;
  const hasLongitude = schema.properties?.longitude !== undefined;
  const hasLocationFields = hasLatitude && hasLongitude;

  // The answer arrives later: apply it to the form as it is then (never the
  // values from when it was asked for), and not at all while the form is
  // locked (a save in flight) — Integrations reviews 28aaaf2/3bdbb62c.
  // Gone (Cancel, a closed pane): a late answer must not bring a discarded
  // draft back through a row that is still alive (review of a64004fd).
  const latest = useRef({ values, onChange, disabled, mounted: true });
  useEffect(() => {
    latest.current = { values, onChange, disabled, mounted: true };
  });
  useEffect(
    () => () => {
      latest.current.mounted = false;
    },
    [],
  );
  /** Applies a location answer; false when it was ignored. */
  const handleLocationRequest = useCallback((lat: number, lon: number) => {
    const now = latest.current;
    if (now.disabled || !now.mounted) return false;
    now.onChange({
      ...now.values,
      latitude: lat,
      longitude: lon,
    });
    return true;
  }, []);

  if (!schema.properties) {
    return <Text tone="muted">{t("noSchemaProperties")}</Text>;
  }

  // `ui:visible_when` hides a field until its siblings match; `ui:sections`
  // groups the rest. Fields in no section render first, in schema order.
  const visible = visibleEntries(schema.properties, values, facts).filter(([name]) => name !== "enabled");
  const visibleByName = new Map(visible);
  const sections = schema["ui:sections"] ?? [];
  const sectioned = new Set(sections.flatMap((section) => section.fields));
  const ungrouped = visible.filter(([name]) => !sectioned.has(name));

  const renderField = ([name, property]: [string, SchemaProperty]) => {
    const isRequired = schema.required?.includes(name);
    const isLocationField = hasLocationFields && (name === "latitude" || name === "longitude");
    const showLocationButton = isLocationField && !!navigator.geolocation;

    // Disable digit_color when color_pattern is not "solid" (visual_clock plugin)
    const isDigitColorField = name === "digit_color";
    const colorPattern = values["color_pattern"] || schema.properties["color_pattern"]?.default || "solid";
    const shouldDisableDigitColor = isDigitColorField && colorPattern !== "solid";
    const fieldDisabled = disabled || shouldDisableDigitColor;
    const id = `${idPrefix}${name}`;
    const requiredHintId = `${id}-required`;
    const showRequired = requiredHints && isRequired && isEmptyValue(values[name]);
    const fieldErrors = errors?.[name] ?? [];
    const errorId = `${id}-error`;
    const describedBy =
      [showRequired ? requiredHintId : "", fieldErrors.length > 0 ? errorId : ""].filter(Boolean).join(" ") ||
      undefined;

    const label = (
      <Label htmlFor={`${idPrefix}${name}`} className="flex items-center gap-1">
        {property.title || name}
        {isRequired && (
          <Text as="span" tone="destructive">
            *
          </Text>
        )}
      </Label>
    );
    const control = (
      <FormField
        name={id}
        fieldKey={name}
        property={property}
        value={values[name]}
        onChange={(val, siblings) => handleFieldChange(name, val, siblings)}
        required={isRequired}
        disabled={fieldDisabled}
        describedBy={describedBy}
        invalid={fieldErrors.length > 0}
        onLocationRequest={showLocationButton ? handleLocationRequest : undefined}
        showLocationButton={showLocationButton}
        isLocationLoading={false}
        allValues={values}
      />
    );

    return (
      <Grid key={name} gap="1.5">
        {/* 07d `324:40267`: a switch ends its label's row (Family … ◉). */}
        {property.type === "boolean" ? (
          <Flex align="center" justify="between" gap="3">
            {label}
            {control}
          </Flex>
        ) : (
          <>
            {label}
            {control}
          </>
        )}
        {property.description && (
          <Text size="xs" tone="muted">
            {property.description}
          </Text>
        )}
        {showRequired && (
          <Flex align="center" gap="1" id={requiredHintId} data-testid="field-required" data-field={name}>
            <AlertCircle className="h-3.5 w-3.5 flex-shrink-0 text-destructive" aria-hidden="true" />
            <Text as="span" size="xs">
              {t("fieldRequired")}
            </Text>
          </Flex>
        )}
        {fieldErrors.length > 0 && (
          <Flex align="start" gap="1" id={errorId} data-testid="field-error" data-field={name}>
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 flex-shrink-0 text-destructive" aria-hidden="true" />
            <Text as="span" size="xs" tone="destructive">
              {fieldErrors.join(" ")}
            </Text>
          </Flex>
        )}
        {showLocationButton && (
          <Text size="xs" tone="muted">
            {t("clickLocationIcon")}
          </Text>
        )}
        {shouldDisableDigitColor && (
          <Text size="xs" tone="muted">
            {t("digitColorNotUsed")}
          </Text>
        )}
      </Grid>
    );
  };

  return (
    <SchemaFormPluginContext.Provider value={pluginId ?? null}>
      <FieldScopeContext.Provider value={rootScope}>
        <Grid gap="4" className={className}>
          {ungrouped.map(renderField)}
          {sections.map((section) => {
            const fields = section.fields
              .filter((name) => visibleByName.has(name))
              .map((name) => [name, visibleByName.get(name)!] as [string, SchemaProperty]);
            if (fields.length === 0) return null;
            return (
              <SchemaFormSection key={section.id} section={section}>
                {fields.map(renderField)}
              </SchemaFormSection>
            );
          })}
        </Grid>
      </FieldScopeContext.Provider>
    </SchemaFormPluginContext.Provider>
  );
}

/** One `ui:sections` group: a fieldset, or a disclosure when collapsible. */
function SchemaFormSection({ section, children }: { section: SchemaSection; children: React.ReactNode }) {
  const headingId = `schema-section-${section.id}`;
  if (section.collapsible) {
    return (
      <Collapsible
        defaultOpen={!section.collapsed}
        className="rounded-lg border"
        data-testid={`schema-section-${section.id}`}
      >
        <CollapsibleTrigger className="flex w-full items-center gap-2 p-3 text-left text-sm font-medium hover:bg-muted/40 [&[data-panel-open]>svg:first-child]:hidden [&:not([data-panel-open])>svg:last-child]:hidden">
          <ChevronRight className="h-4 w-4" aria-hidden="true" />
          <ChevronDown className="h-4 w-4" aria-hidden="true" />
          {section.title}
        </CollapsibleTrigger>
        <CollapsibleContent>
          <Grid gap="4" className="border-t p-3">
            {section.description && (
              <Text size="xs" tone="muted">
                {section.description}
              </Text>
            )}
            {children}
          </Grid>
        </CollapsibleContent>
      </Collapsible>
    );
  }
  return (
    // 07d: a group is a mono caps label over its rows, with no box (BB-FC-9).
    <fieldset className="grid gap-4" aria-labelledby={headingId} data-testid={`schema-section-${section.id}`}>
      <legend id={headingId} className={`mb-2 ${SECTION_LABEL_CLASS}`}>
        {section.title}
      </legend>
      {section.description && (
        <Text size="xs" tone="muted">
          {section.description}
        </Text>
      )}
      {children}
    </fieldset>
  );
}

export type { JSONSchema, SchemaProperty, SchemaSection };
