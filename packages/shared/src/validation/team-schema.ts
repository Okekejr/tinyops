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

export type SendInvitationInput = z.infer<typeof sendInvitationSchema>;
export type ChangeMemberRoleInput = z.infer<typeof changeMemberRoleSchema>;
