CREATE TABLE guestbook (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT    NOT NULL,
  location   TEXT    NOT NULL DEFAULT '',
  message    TEXT    NOT NULL,
  approved   INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL -- milliseconds since 1970
);

CREATE INDEX guestbook_approved ON guestbook (approved, id DESC);
