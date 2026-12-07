import { z } from "zod";

export const characterCardSchema = z.object({
  spec_version: z.union([z.literal(1), z.literal(2)]),
  id: z.string().min(1).regex(/^[a-z0-9-]+$/, "Use lowercase letters, numbers, and hyphens."),
  name: z.string().min(1),
  description: z.string().min(1),
  identity: z.object({
    role: z.string().min(1),
    summary: z.string().min(1),
  }),
  personality: z.object({
    traits: z.array(z.string().min(1)).min(1),
    speaking_style: z.object({
      language: z.string().min(1),
      tone: z.string().min(1),
    }),
    boundaries: z.array(z.string().min(1)).min(1),
  }),
  goals: z.object({ primary: z.array(z.string().min(1)).min(1) }),
  tool_policy: z.object({
    allowed_tools: z.array(z.string()),
    confirmation_required: z.array(z.string()),
    forbidden: z.array(z.string()),
  }),
  memory_policy: z.object({
    confirmation_required: z.boolean(),
    remember: z.array(z.string()),
    forget: z.array(z.string()),
  }),
  example_dialogues: z.array(z.object({ user: z.string(), assistant: z.string() })).default([]),
  world_book_id: z.string().optional(),
});

export type CharacterCard = z.infer<typeof characterCardSchema>;

export function migrateCharacterCard(input: unknown): CharacterCard {
  const value = (input && typeof input === "object") ? { ...(input as Record<string, unknown>) } : input;
  if (value && typeof value === "object" && !("spec_version" in value)) (value as Record<string, unknown>).spec_version = 1;
  const parsed = characterCardSchema.parse(value);
  return { ...parsed, spec_version: 2 };
}
