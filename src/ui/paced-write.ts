import { createCollection, createPacedMutations, localOnlyCollectionOptions, throttleStrategy } from '@tanstack/react-db';
import { z } from 'zod';
import { CHANGE_CATEGORIES } from '../change-category.ts';
import type {
  GetItemResponses, UpdateItemResponses, GenerateItemResponses, PublishItemResponses,
  DeleteItemResponses, WithdrawItemResponses, PinItemResponses, PutSyndicationResponses, DraftNoteResponses, ClassifyChangeResponses,
  UploadMediaResponses, DeleteMediaResponses, RefreshItemResponses,
} from '../../sdk/dist/browser.js';

const kind = z.enum(['fragment', 'thread']);
export const draftWriteSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('save'), text: z.string(), kind: kind.optional() }),
  z.object({ type: z.literal('upload'), file: z.instanceof(File), inline: z.boolean().optional(), poster: z.instanceof(File).optional() }),
  z.object({ type: z.literal('delete-media'), mediaId: z.string() }),
  z.object({ type: z.literal('refresh'), note: z.string() }),
  z.object({ type: z.literal('generate'), scope: z.number().int().nonnegative(), proceed: z.boolean().optional() }),
  z.object({ type: z.literal('restore'), version: z.number().int().positive() }),
  // category: the change category the author confirmed (studio-private); omitted when the classifier did not run.
  // tangle: the author confirmed the new items a thread's `![[+ …]]` spans make (tangling-plan §2.2).
  // visibility: named, or the blyg's default for an item never public (decision #94; Venkat, 2026-11-22).
  z.object({ type: z.literal('publish'), note: z.string(), generated: z.boolean(), category: z.enum(CHANGE_CATEGORIES).nullable().optional(), tangle: z.boolean().optional(), visibility: z.enum(['public', 'private']).optional() }),
  z.object({ type: z.literal('delete') }),
  z.object({ type: z.literal('withdraw') }),
  z.object({ type: z.literal('pin'), version: z.number().int().positive() }),
  // §16.14 syndication: the whole list, written in place (no version).
  z.object({ type: z.literal('syndication'), entries: z.array(z.object({ url: z.string(), version: z.number().int().positive() })) }),
  // history: summarize the whole revision history to date (session 61), not just this change.
  z.object({ type: z.literal('draft-note'), history: z.boolean().optional() }),
  z.object({ type: z.literal('classify') }),
  z.object({ type: z.literal('update'), changes: z.object({
    kind: kind.optional(),
    highlight: z.enum(['default', 'show', 'hide']).optional(),
    responses: z.enum(['default', 'show', 'hide']).optional(),
    stubOf: z.null().optional(),
  }) }),
]);
export type DraftWrite = z.infer<typeof draftWriteSchema>;
type Results = {
  save: UpdateItemResponses[200]; generate: GenerateItemResponses[200];
  restore: GetItemResponses[200]; publish: PublishItemResponses[200];
  delete: DeleteItemResponses[200]; withdraw: WithdrawItemResponses[200];
  pin: PinItemResponses[200]; syndication: PutSyndicationResponses[200]; 'draft-note': DraftNoteResponses[200]; classify: ClassifyChangeResponses[200];
  update: UpdateItemResponses[200]; upload: UploadMediaResponses[201] | UploadMediaResponses[200];
  'delete-media': DeleteMediaResponses[200]; refresh: RefreshItemResponses[200];
};
const requestSchema = z.object({ key: z.string(), revision: z.number().int(), command: draftWriteSchema });
type Request = z.infer<typeof requestSchema>;

/** All commands share one scheduler and one persistence handler. */
export function createPacedDraftAction(
  dispatch: (command: DraftWrite) => Promise<unknown>,
  onMutate?: (command: DraftWrite) => void,
) {
  const requests = createCollection(localOnlyCollectionOptions({
    schema: requestSchema, getKey: row => row.key,
  }));
  const strategy = throttleStrategy({ wait: 0, leading: true, trailing: true });
  let sequence = 0;
  const mutationFn: Parameters<typeof createPacedMutations<DraftWrite, Request>>[0]['mutationFn'] = async ({ transaction }) => {
    const request = transaction.mutations.find(mutation => mutation.collection.id === requests.id)!;
    transaction.metadata.result = await dispatch(request.modified.command);
    // Local-only command rows record requests, even when item text is unchanged.
    requests.utils.acceptMutations(transaction as unknown as Parameters<typeof requests.utils.acceptMutations>[0]);
  };
  const createAction = () => {
    const key = String(++sequence);
    return createPacedMutations<DraftWrite, Request>({
      strategy, mutationFn,
      onMutate: command => {
        const revision = ++sequence;
        if (requests.has(key)) requests.update(key, row => {
          row.revision = revision; row.command = command;
        });
        else requests.insert({ key, revision, command });
        onMutate?.(command);
      },
    });
  };
  let saves = createAction();
  return function write<W extends DraftWrite>(input: W): Promise<Results[W['type']]> {
    const command = draftWriteSchema.parse(input);
    const mutate = command.type === 'save' ? saves : createAction();
    // A command closes this save group. Later text cannot merge across it.
    if (command.type !== 'save') saves = createAction();
    const transaction = mutate(command);
    return transaction.when('settled').then(() => {
      if (command.type !== 'save') {
        // This command finished after every earlier save group. Drop those
        // completed request rows; later groups have larger keys.
        const request = transaction.mutations.find(mutation => mutation.collection.id === requests.id)!;
        const completed = [...requests.keys()].filter(key => Number(key) <= Number(request.key));
        if (completed.length) void requests.delete(completed).when('settled').catch(() => undefined);
      }
      return transaction.metadata.result as Results[W['type']];
    });
  };
}
