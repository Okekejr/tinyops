import { SetMetadata } from '@nestjs/common';

export const SKIP_ORG_DELETION_CHECK_KEY = 'skipOrgDeletionCheck';
export const SkipOrgDeletionCheck = () => SetMetadata(SKIP_ORG_DELETION_CHECK_KEY, true);
