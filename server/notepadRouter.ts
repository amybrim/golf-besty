import { TRPCError } from "@trpc/server";
import { publicProcedure, router } from "./_core/trpc";
import {
  createNotepadRateLimiter,
  enforceNotepadRequestOrigin,
  getNotepadRequestAddress,
  notepadRecognitionInputSchema,
  recognizeHandwriting,
  type NotepadRateLimiter,
} from "./notepadRecognition";

/** A factory isolates rate-limit state for persistent real-router caller tests. */
export function createNotepadRouter(limiter: NotepadRateLimiter = createNotepadRateLimiter()) {
  return router({
    recognize: publicProcedure
      .input(notepadRecognitionInputSchema)
      .mutation(async ({ input, ctx }) => {
        enforceNotepadRequestOrigin(ctx.req);
        if (!limiter.allow(getNotepadRequestAddress(ctx.req))) {
          throw new TRPCError({
            code: "TOO_MANY_REQUESTS",
            message: "Online reading needs a short rest. Please wait a minute and try again.",
          });
        }
        return recognizeHandwriting(input);
      }),
  });
}

// Public on purpose: Wally is guest-based; this free endpoint needs no new login.
export const notepadRouter = createNotepadRouter();
