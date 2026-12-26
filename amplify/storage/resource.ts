import { defineStorage } from "@aws-amplify/backend";

export const storage = defineStorage({
  name: "synapseBackups",
  access: (allow) => ({
    "backups/{entity_id}/*": [allow.entity("identity").to(["read", "write", "delete"])],
  }),
});
