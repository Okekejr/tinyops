'use client';

import { useState } from 'react';
import { MoreHorizontal, ShieldCheck, UserMinus, Crown } from 'lucide-react';
import { Avatar } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

interface MemberRowProps {
  id: string;
  name: string | null;
  email: string;
  role: string;
  avatarUrl?: string | null;
  isCurrentUser: boolean;
  currentUserRole: string;
  onChangeRole?: (id: string, newRole: string) => void;
  onRemove?: (id: string) => void;
  onTransferOwnership?: (userId: string) => void;
}

const roleBadgeVariant: Record<string, 'accent' | 'default' | 'warning'> = {
  owner: 'accent',
  admin: 'warning',
  member: 'default',
};

export function MemberRow({
  id,
  name,
  email,
  role,
  avatarUrl,
  isCurrentUser,
  currentUserRole,
  onChangeRole,
  onRemove,
  onTransferOwnership,
}: MemberRowProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const canManage = (currentUserRole === 'owner' || currentUserRole === 'admin') && !isCurrentUser && role !== 'owner';
  const canTransfer = currentUserRole === 'owner' && role === 'admin';

  return (
    <div className="flex items-center gap-3 rounded-lg px-4 py-3 hover:bg-surface-secondary/30 transition-colors">
      <Avatar name={name} email={email} avatarUrl={avatarUrl} size="md" />
      <div className="flex-1 min-w-0">
        <p className="text-sm font-medium text-content-primary truncate">
          {name ?? email.split('@')[0]}
          {isCurrentUser && <span className="text-content-tertiary font-normal"> (you)</span>}
        </p>
        <p className="text-2xs text-content-tertiary truncate">{email}</p>
      </div>
      <Badge variant={roleBadgeVariant[role] ?? 'default'} className="capitalize">
        {role}
      </Badge>

      {canManage && (
        <div className="relative">
          <button
            onClick={() => setMenuOpen(!menuOpen)}
            aria-label={`Actions for ${name ?? email}`}
            className="p-1.5 rounded-md text-content-tertiary hover:text-content-secondary hover:bg-surface-tertiary transition-colors"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>

          {menuOpen && (
            <>
              <div className="fixed inset-0 z-30" onClick={() => setMenuOpen(false)} />
              <div className="absolute right-0 top-full mt-1 z-40 w-52 rounded-lg border border-edge bg-surface-primary shadow-xl py-1">
                {role === 'member' && (
                  <button
                    onClick={() => { onChangeRole?.(id, 'admin'); setMenuOpen(false); }}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-xs text-content-secondary hover:text-content-primary hover:bg-surface-secondary transition-colors"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Promote to Admin
                  </button>
                )}
                {role === 'admin' && (
                  <button
                    onClick={() => { onChangeRole?.(id, 'member'); setMenuOpen(false); }}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-xs text-content-secondary hover:text-content-primary hover:bg-surface-secondary transition-colors"
                  >
                    <ShieldCheck className="h-3.5 w-3.5" />
                    Change to Member
                  </button>
                )}
                {canTransfer && (
                  <button
                    onClick={() => { onTransferOwnership?.(id); setMenuOpen(false); }}
                    className="flex w-full items-center gap-2.5 px-3 py-2 text-xs text-content-secondary hover:text-content-primary hover:bg-surface-secondary transition-colors"
                  >
                    <Crown className="h-3.5 w-3.5" />
                    Transfer Ownership
                  </button>
                )}
                <button
                  onClick={() => { onRemove?.(id); setMenuOpen(false); }}
                  className="flex w-full items-center gap-2.5 px-3 py-2 text-xs text-danger hover:bg-danger/5 transition-colors"
                >
                  <UserMinus className="h-3.5 w-3.5" />
                  Remove from Team
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
