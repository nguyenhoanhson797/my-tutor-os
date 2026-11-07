/** Moderation shapes from `application/mytutoros/platform/admin/service.py` and `moderation/service.py`. */

export interface OperatorReport {
  id: string;
  listing_id: string;
  reason: string;
  description: string;
  state: string;
  created_at: string;
}

export interface OperatorListing {
  id: string;
  title: string;
  state: string;
  creator?: { id: string | null; display_name: string | null } | null;
}

export interface OperatorAudit {
  id: string;
  listing_id: string;
  action: string;
  reason: string;
  previous_state: string;
  new_state: string;
  created_at: string;
}
