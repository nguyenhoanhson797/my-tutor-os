export interface Listing {
  id: string; release_id: string; creator_id: string; title: string; description: string;
  category: string; language: string; state: 'pending' | 'approved' | 'rejected' | 'suspended' | 'appealed'; commerce_available: false;
}
export interface Review { id: string; rating: number; text: string; verified_use: boolean; created_at: string }
export interface Report { id: string; listing_id: string; reason: string; description: string; state: string; created_at: string }
export interface Audit { id: string; listing_id: string; action: string; reason: string; previous_state: string; new_state: string; created_at: string }
