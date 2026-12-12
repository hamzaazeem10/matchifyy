import { useCallback, useRef, useState } from 'react';
import type { z } from 'zod';
import { ApiError, messageOf } from '@/api/http';

type Errors<V> = Partial<Record<keyof V & string, string>>;

/** Problems per field, first one each. */
export function fieldErrors<V>(schema: z.ZodType, values: V): Errors<V> {
  const result = schema.safeParse(values);
  const errors: Record<string, string> = {};
  if (!result.success) for (const issue of result.error.issues) errors[String(issue.path[0])] ??= issue.message;
  return errors as Errors<V>;
}

/**
 * Form state with a Zod schema. A field is checked when it is left (if something was typed) and everything on submit.
 * Problems the server finds land on their fields too: `serverFields` maps its names to the form's.
 */
export function useForm<V extends object, Out>(options: {
  schema: z.ZodType<Out>;
  initial: V;
  serverFields?: Record<string, keyof V & string>;
  onSubmit: (values: Out) => Promise<void>;
}) {
  const { schema, initial, serverFields, onSubmit } = options;
  const [values, setValues] = useState<V>(initial);
  const [errors, setErrors] = useState<Errors<V>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // State updates arrive a moment later; this stops a double tap from submitting twice.
  const submitting = useRef(false);

  const set = useCallback(<K extends keyof V & string>(key: K, value: V[K]) => {
    setValues((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => (prev[key] ? { ...prev, [key]: undefined } : prev));
  }, []);

  function check(key: keyof V & string) {
    const value = values[key];
    if (typeof value === 'string' && !value.trim()) return;
    setErrors((prev) => ({ ...prev, [key]: fieldErrors(schema, values)[key] }));
  }

  async function submit() {
    if (submitting.current) return;
    setFormError(null);
    const parsed = schema.safeParse(values);
    if (!parsed.success) {
      setErrors(fieldErrors(schema, values));
      return;
    }
    setErrors({});
    submitting.current = true;
    setBusy(true);
    try {
      await onSubmit(parsed.data);
    } catch (error) {
      const onFields: Record<string, string> = {};
      if (error instanceof ApiError) {
        for (const [name, message] of Object.entries(error.fields)) {
          const key = serverFields?.[name];
          if (key) onFields[key] = message;
        }
      }
      setErrors(onFields as Errors<V>);
      if (!Object.keys(onFields).length) setFormError(messageOf(error));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return { values, errors, formError, busy, set, check, submit };
}
