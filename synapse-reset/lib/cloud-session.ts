export type CloudUser = {
  id: string;
  email?: string;
  user_metadata?: Record<string, unknown>;
  app_metadata?: { provider?: string; providers?: string[] };
};

export type CloudSession = {
  user: CloudUser;
  access_token?: string;
};
