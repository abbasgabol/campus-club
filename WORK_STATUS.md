# Delivery notes

Post images use a bounded data field on the existing post record. The composer requires an image description and limits images to 1 MB. Link cards display the supplied URL locally without requesting page metadata from the server.

Dedicated image storage access rules were not changed. That portion of the requested work remains unverified and requires an authorized operator.

## Production rollout

The local typecheck, test suite and build pass. The desktop settings pages were exercised with mocked data and screenshots are in artifacts/settings.

Production migrations have not been applied or verified from this workspace. The new migrations are 202612250005 through 202612250008. The repository has no linked deployment or database CLI configuration available here. Do not treat the local checks as proof of a production rollout.
