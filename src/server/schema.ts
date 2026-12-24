import { HiveError, type ErrorCode } from './errors.ts';

/** The subset of JSON Schema that HIVE uses for API bodies, tool arguments and model output. */
export interface Schema {
  type: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean';
  properties?: Record<string, Schema>;
  required?: string[];
  items?: Schema;
  enum?: readonly (string | number)[];
  minLength?: number;
  maxLength?: number;
  minItems?: number;
  maxItems?: number;
  minimum?: number;
  maximum?: number;
  pattern?: string;
  nullable?: boolean;
  /** Free-form object: keys are not checked. */
  open?: boolean;
}

/** Returns the first problem, or null. Unknown keys are problems unless the schema is open. */
export function problem(schema: Schema, value: unknown, path = 'value'): string | null {
  if (value === null) return schema.nullable ? null : `${path} must not be null`;
  switch (schema.type) {
    case 'object': {
      if (typeof value !== 'object' || Array.isArray(value)) return `${path} must be an object`;
      const record = value as Record<string, unknown>;
      for (const key of schema.required ?? []) if (record[key] === undefined) return `${path}.${key} is required`;
      for (const key of Object.keys(record)) {
        const child = Object.hasOwn(schema.properties ?? {}, key) ? schema.properties![key] : undefined;
        if (!child) {
          if (schema.open) continue;
          return `${path}.${key.slice(0, 40)} is not a known field`;
        }
        if (record[key] === undefined) continue;
        const found = problem(child, record[key], `${path}.${key}`);
        if (found) return found;
      }
      return null;
    }
    case 'array': {
      if (!Array.isArray(value)) return `${path} must be a list`;
      if (schema.minItems !== undefined && value.length < schema.minItems) return `${path} needs at least ${schema.minItems} items`;
      if (schema.maxItems !== undefined && value.length > schema.maxItems) return `${path} allows at most ${schema.maxItems} items`;
      for (let i = 0; schema.items && i < value.length; i++) {
        const found = problem(schema.items, value[i], `${path}[${i}]`);
        if (found) return found;
      }
      return null;
    }
    case 'string': {
      if (typeof value !== 'string') return `${path} must be text`;
      if (schema.minLength !== undefined && value.trim().length < schema.minLength) return `${path} needs at least ${schema.minLength} characters`;
      if (schema.maxLength !== undefined && value.length > schema.maxLength) return `${path} allows at most ${schema.maxLength} characters`;
      if (schema.enum && !schema.enum.includes(value)) return `${path} must be one of: ${schema.enum.join(', ')}`;
      if (schema.pattern && !new RegExp(schema.pattern, 'u').test(value)) return `${path} has the wrong format`;
      return null;
    }
    case 'integer':
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return `${path} must be a number`;
      if (schema.type === 'integer' && !Number.isInteger(value)) return `${path} must be a whole number`;
      if (schema.minimum !== undefined && value < schema.minimum) return `${path} must be at least ${schema.minimum}`;
      if (schema.maximum !== undefined && value > schema.maximum) return `${path} must be at most ${schema.maximum}`;
      if (schema.enum && !schema.enum.includes(value)) return `${path} must be one of: ${schema.enum.join(', ')}`;
      return null;
    }
    case 'boolean':
      return typeof value === 'boolean' ? null : `${path} must be true or false`;
  }
}

export function validate<T>(schema: Schema, value: unknown, code: ErrorCode = 'invalid_input', name = 'value'): T {
  const found = problem(schema, value, name);
  if (found) throw new HiveError(code, found);
  return value as T;
}

/** Converts to the JSON Schema dialect that model servers accept. */
export function toJsonSchema(schema: Schema): Record<string, unknown> {
  const { nullable: _n, open: _o, properties, items, ...rest } = schema;
  return {
    ...rest,
    ...(properties ? { properties: Object.fromEntries(Object.entries(properties).map(([k, v]) => [k, toJsonSchema(v)])), additionalProperties: false } : {}),
    ...(items ? { items: toJsonSchema(items) } : {}),
  };
}

const str = (maxLength: number, minLength = 0): Schema => ({ type: 'string', maxLength, minLength });

/** What a model must return for each kind of output. */
export const OUTPUT_SCHEMAS = {
  text: {
    type: 'object', required: ['text'],
    properties: { text: str(40_000, 1), open_questions: { type: 'array', maxItems: 8, items: str(600) } },
  },
  findings: {
    type: 'object', required: ['findings'],
    properties: {
      findings: {
        type: 'array', maxItems: 12,
        items: { type: 'object', required: ['claim', 'quote'], properties: { claim: str(600, 1), quote: str(900, 1) } },
      },
    },
  },
  critique: {
    type: 'object', required: ['verdict', 'issues'],
    properties: {
      verdict: { type: 'string', enum: ['pass', 'fail', 'uncertain'] },
      issues: { type: 'array', maxItems: 8, items: str(600) },
    },
  },
  plan: {
    type: 'object', required: ['tasks'],
    properties: {
      tasks: {
        type: 'array', minItems: 1, maxItems: 8,
        items: {
          type: 'object', required: ['id', 'title', 'role', 'instructions', 'depends_on'],
          properties: {
            id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,24}$' },
            title: str(90, 3),
            role: { type: 'string', enum: ['researcher', 'analyst', 'developer'] },
            instructions: str(1200, 10),
            depends_on: { type: 'array', maxItems: 8, items: { type: 'string', maxLength: 24 } },
          },
        },
      },
    },
  },
  observations: {
    type: 'object', required: ['observations'],
    properties: {
      observations: {
        type: 'array', maxItems: 20,
        items: {
          type: 'object', required: ['file', 'quote', 'problem', 'severity'],
          properties: { file: str(400, 1), quote: str(600, 1), problem: str(900, 5), severity: { type: 'string', enum: ['high', 'medium', 'low'] } },
        },
      },
    },
  },
  patch: { type: 'object', open: true },
  data: { type: 'object', open: true },
} as const satisfies Record<string, Schema>;
