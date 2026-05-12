import { z } from 'zod';
import { APPROVAL_ACTIONS } from '../constants/approval-actions';

export const sendInvitationSchema = z.object({
  email: z.string().email('Must be a valid email address'),
  role: z.enum(['admin', 'member'], {
    errorMap: () => ({ message: 'Role must be admin or member' }),
  }),
});

export const changeMemberRoleSchema = z.object({
  role: z.enum(['admin', 'member', 'owner'], {
    errorMap: () => ({ message: 'Role must be admin, member, or owner' }),
  }),
});

export const acceptInvitationSchema = z.object({
  token: z
    .string()
    .min(1, 'This invitation link appears to be incomplete. Please use the full link from your email.')
    .length(64, 'This invitation link is invalid. Please ask your team admin to resend it.')
    .regex(/^[0-9a-f]+$/, 'This invitation link is invalid. Please ask your team admin to resend it.'),
});

export const transferOwnershipSchema = z.object({
  newOwnerId: z.string().uuid('Something went wrong. Please try again.'),
});

export const updateApprovalSettingsSchema = z.object({
  requireApprovalFor: z.array(z.enum(APPROVAL_ACTIONS)),
});

export type SendInvitationInput = z.infer<typeof sendInvitationSchema>;
export type ChangeMemberRoleInput = z.infer<typeof changeMemberRoleSchema>;
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;
export type TransferOwnershipInput = z.infer<typeof transferOwnershipSchema>;
export const undoTransferSchema = z.object({
  token: z
    .string()
    .length(64, 'Invalid undo token')
    .regex(/^[a-f0-9]+$/, 'Invalid undo token'),
});

export type UpdateApprovalSettingsInput = z.infer<typeof updateApprovalSettingsSchema>;
export type UndoTransferInput = z.infer<typeof undoTransferSchema>;

export const INVITATION_STATUSES = ['pending', 'accepted', 'revoked'] as const;
export type InvitationStatus = (typeof INVITATION_STATUSES)[number];

export const invitationStatusSchema = z.enum(INVITATION_STATUSES, {
  errorMap: () => ({ message: 'Status must be pending, accepted, or revoked' }),
});

export const ACTIVITY_CATEGORIES = ['team', 'policy', 'rule', 'override', 'integration', 'freeze', 'approval'] as const;
export type ActivityCategory = (typeof ACTIVITY_CATEGORIES)[number];

export const activityCategorySchema = z.enum(ACTIVITY_CATEGORIES, {
  errorMap: () => ({ message: 'Invalid activity filter' }),
});
