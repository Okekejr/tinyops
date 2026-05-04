import { SetMetadata } from '@nestjs/common';

export const SKIP_DELETION_CHECK_KEY = 'skipDeletionCheck';
export const SkipDeletionCheck = () => SetMetadata(SKIP_DELETION_CHECK_KEY, true);
