import { z } from 'zod';
import { APPROVAL_ACTIONS } from '../constants/approval-actions';

export const approvalRequestSchema = z.object({
  ruleId: z.string().uuid('Invalid rule reference'),
  actionType: z.enum(APPROVAL_ACTIONS, {
    errorMap: () => ({ message: 'Invalid approval action type' }),
  }),
  notes: z.string().trim().max(500, 'Notes must be under 500 characters').optional(),
});

export type ApprovalRequestInput = z.infer<typeof approvalRequestSchema>;

export const approvalCommentSchema = z.object({
  comment: z.string().trim().max(500, 'Comment must be under 500 characters').optional(),
});

export type ApprovalCommentInput = z.infer<typeof approvalCommentSchema>;
