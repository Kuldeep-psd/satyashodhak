CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS books (
  id text PRIMARY KEY,
  title text NOT NULL,
  author text NOT NULL,
  collection text NOT NULL,
  keywords text NOT NULL,
  official_url text NOT NULL,
  file_url text NOT NULL,
  availability text NOT NULL
);

CREATE TABLE IF NOT EXISTS passages (
  id text PRIMARY KEY,
  book_id text NOT NULL REFERENCES books (id),
  page integer NOT NULL,
  text text NOT NULL,
  -- halfvec is half the size of vector, and the index only needs it to rank.
  embedding halfvec(384) NOT NULL,
  search tsvector GENERATED ALWAYS AS (to_tsvector('english', text)) STORED
);
