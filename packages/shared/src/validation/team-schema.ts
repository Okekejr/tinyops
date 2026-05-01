import { z } from 'zod';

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

const APPROVAL_ACTIONS = [
  'enable_production_rule',
  'delete_rule_with_history',
  'edit_active_policy',
] as const;

export const updateApprovalSettingsSchema = z.object({
  requireApprovalFor: z.array(z.enum(APPROVAL_ACTIONS)),
});

export type SendInvitationInput = z.infer<typeof sendInvitationSchema>;
export type ChangeMemberRoleInput = z.infer<typeof changeMemberRoleSchema>;
export type AcceptInvitationInput = z.infer<typeof acceptInvitationSchema>;
export type TransferOwnershipInput = z.infer<typeof transferOwnershipSchema>;
export type UpdateApprovalSettingsInput = z.infer<typeof updateApprovalSettingsSchema>;
