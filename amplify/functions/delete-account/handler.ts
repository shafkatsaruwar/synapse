import {
  AdminDeleteUserCommand,
  CognitoIdentityProviderClient,
} from "@aws-sdk/client-cognito-identity-provider";

const cognito = new CognitoIdentityProviderClient({});

type DeleteEvent = {
  identity?: { sub?: string; username?: string };
  request?: { headers?: Record<string, string | undefined> };
};

/**
 * Deletes only the signed-in Cognito user. The username comes from the
 * verified caller identity, never from request input.
 */
export const handler = async (event: DeleteEvent) => {
  const username = event.identity?.username;
  const userPoolId = process.env.USER_POOL_ID;
  if (!username || !userPoolId) {
    return { ok: false, error: "Authentication required" };
  }
  await cognito.send(
    new AdminDeleteUserCommand({
      UserPoolId: userPoolId,
      Username: username,
    }),
  );
  return { ok: true };
};
