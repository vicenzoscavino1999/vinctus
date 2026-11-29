import { z } from 'zod';
import type { CreatePostUploadingInput } from '@/shared/lib/firestore-post-upload';
import type { CreateStoryInput, StoryMediaType, StoryRead } from '@/shared/lib/firestore/stories';
import type { PostCommentRead } from '@/shared/lib/firestore/postEngagement';
import type { PostRead } from '@/shared/lib/firestore/posts';
import type { PostPage, PostReadCursor } from '@/shared/lib/post-reads-client';
import { idSchema, limitSchema, urlSchema } from '@/shared/lib/validators';
import { LIMITS } from '@/shared/lib/firestore/firestoreContract';

export type {
  CreatePostUploadingInput,
  CreateStoryInput,
  PostCommentRead,
  PostRead,
  StoryMediaType,
  StoryRead,
};

export type PaginatedResult<T> = PostPage<T>;
export type PostCursor = PostReadCursor | undefined | null;

export const postIdSchema = idSchema;
export const storyIdSchema = idSchema;
export const userIdSchema = idSchema;
export const paginationLimitSchema = limitSchema;
export const reportReasonSchema = z.enum(['spam', 'harassment', 'abuse', 'fake', 'other']);
export type UserReportReason = z.infer<typeof reportReasonSchema>;
export const reportDetailsSchema = z
  .string()
  .trim()
  .max(LIMITS.reports.detailsMaxLength)
  .nullable()
  .optional();

export const authorSnapshotSchema = z.object({
  displayName: z.string().trim().min(1).max(120),
  photoURL: urlSchema.nullable(),
});

export const commentTextSchema = z.string().trim().min(1).max(LIMITS.comments.textMaxLength);

/** People picked with "@" in a post or comment (firestore.rules allows up to 10). */
export const MAX_MENTIONS = 10;
export const mentionsSchema = z.array(idSchema).max(MAX_MENTIONS);

export const OWNER_IDS_READ_CHUNK_SIZE = 200;
export const ownerIdsSchema = z.array(idSchema).min(1).max(OWNER_IDS_READ_CHUNK_SIZE);

export const createStoryInputSchema = z.object({
  storyId: idSchema.optional(),
  ownerId: idSchema,
  ownerName: z.string().trim().min(1).max(LIMITS.stories.ownerNameMaxLength).nullable(),
  ownerPhoto: urlSchema.max(LIMITS.stories.photoURLMaxLength).nullable(),
  mediaType: z.enum(['image', 'video']),
  mediaUrl: urlSchema.max(LIMITS.stories.mediaUrlMaxLength),
  mediaPath: z.string().trim().min(1).max(LIMITS.stories.mediaPathMaxLength),
  thumbUrl: urlSchema.max(LIMITS.stories.mediaUrlMaxLength).nullable().optional(),
  thumbPath: z.string().trim().min(1).max(LIMITS.stories.mediaPathMaxLength).nullable().optional(),
  visibility: z.literal('friends').optional(),
});

export const createPostUploadingInputSchema = z
  .object({
    postId: idSchema,
    authorId: idSchema,
    authorSnapshot: authorSnapshotSchema,
    title: z
      .string()
      .trim()
      .max(LIMITS.posts.titleMaxLength)
      .transform((title) => title || null)
      .nullable()
      .optional(),
    text: z.string().trim().max(LIMITS.posts.textMaxLength),
    groupId: idSchema.nullable().optional(),
    categoryId: z
      .string()
      .trim()
      .min(1)
      .max(LIMITS.posts.categoryIdMaxLength)
      .nullable()
      .optional(),
    mentions: mentionsSchema.optional(),
  })
  .refine((input) => Boolean(input.text || input.title?.trim()), {
    message: 'Escribe un título o una descripción.',
  });

export const updatePostPatchSchema = z
  .record(z.string(), z.unknown())
  .refine((patch) => Object.keys(patch).length > 0, { message: 'Patch cannot be empty' });

export const createPostReportInputSchema = z.object({
  reporterUid: userIdSchema,
  postId: postIdSchema,
  postAuthorId: userIdSchema.nullable().optional(),
  reason: reportReasonSchema,
  details: reportDetailsSchema,
});

export const createPostCommentReportInputSchema = z.object({
  reporterUid: userIdSchema,
  postId: postIdSchema,
  commentId: idSchema,
  commentAuthorId: userIdSchema.nullable().optional(),
  reason: reportReasonSchema,
  details: reportDetailsSchema,
});

export const createStoryReportInputSchema = z.object({
  reporterUid: userIdSchema,
  storyId: storyIdSchema,
  storyOwnerId: userIdSchema.nullable().optional(),
  reason: reportReasonSchema,
  details: reportDetailsSchema,
});
