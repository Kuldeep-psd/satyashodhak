-- Built after loading, which is much faster than updating them row by row.
CREATE INDEX IF NOT EXISTS passages_embedding ON passages USING hnsw (embedding halfvec_cosine_ops);
CREATE INDEX IF NOT EXISTS passages_search ON passages USING gin (search);
CREATE INDEX IF NOT EXISTS passages_book ON passages (book_id);
ANALYZE books;
ANALYZE passages;
