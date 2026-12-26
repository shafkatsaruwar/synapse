import { defineBackend } from "@aws-amplify/backend";
import { auth } from "./auth/resource";
import { data } from "./data/resource";
import { storage } from "./storage/resource";
import { deleteAccount } from "./functions/delete-account/resource";

const backend = defineBackend({
  auth,
  data,
  storage,
  deleteAccount,
});

backend.deleteAccount.addEnvironment("USER_POOL_ID", backend.auth.resources.userPool.userPoolId);
backend.auth.resources.userPool.grant(backend.deleteAccount.resources.lambda, "cognito-idp:AdminDeleteUser");
