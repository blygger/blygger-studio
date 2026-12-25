-- An OAuth grant has no fixed end (studio#245). It lives while its client
-- keeps renewing it, and each refresh token is good for 90 days after it is
-- issued. A grant recorded before this change is listed until its old 30-day
-- deadline, which can fall before its newest refresh token lapses. List each
-- such grant until that token lapses, so none is hidden while it can still be
-- renewed; its next refresh moves the end to 90 days later. Manual tokens keep
-- their fixed end. The provider stores dates as ISO text.
UPDATE oauth_authorizations SET expires = (
  SELECT MAX(CAST(strftime('%s', token.expiresAt) AS INTEGER)) FROM "oauthRefreshToken" AS token
  WHERE token.authorizationCodeId = oauth_authorizations.grant_id AND token.revoked IS NULL
) WHERE manual = 0 AND EXISTS (
  SELECT 1 FROM "oauthRefreshToken" AS token
  WHERE token.authorizationCodeId = oauth_authorizations.grant_id AND token.revoked IS NULL
);
