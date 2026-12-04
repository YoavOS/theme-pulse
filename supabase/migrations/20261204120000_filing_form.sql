-- "From the filings": which form the annual text came from (10-K, 20-F, 40-F or an IPO prospectus).
ALTER TABLE public.filing_texts ADD COLUMN IF NOT EXISTS tenk_form text;
