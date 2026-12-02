/** The attachment use cases (`FEAT-015`, `C-014`, `C-067`, `C-094`). */
export { admitAttachment, type AdmitAttachmentInput } from './admit-attachment.ts';
export {
  describeAttachment,
  type DescribeAttachmentInput,
} from './describe-attachment.ts';
export {
  readAttachmentMedia,
  type ReadAttachmentMediaInput,
} from './read-attachment-media.ts';
export {
  collectAttachmentExport,
  type CollectAttachmentExportResult,
} from './collect-attachment-export.ts';
export {
  discardDraftAttachments,
  type DiscardDraftAttachmentsResult,
  type DraftAttachmentsDiscarded,
} from './discard-draft-attachments.ts';
