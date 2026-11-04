# AWS deployment

Creates a VPC, an HTTPS load balancer, ECS Fargate services for the app and worker, ECR repositories, Redis on ElastiCache, Secrets Manager entries and CloudWatch logs. The database stays on Supabase.

## Before you start
- An AWS account, with credentials for the Terraform and AWS CLIs.
- A domain, and an ACM certificate for it in the same region.
- Decide where the Terraform state lives. It holds the generated Redis password, so use a private, encrypted S3 backend.

## First deployment
1. Create the repositories and secrets first, because the services need an image to start.
   ```bash
   cd infra/terraform
   terraform init
   terraform apply -target=aws_ecr_repository.app -target=aws_ecr_repository.worker -target=aws_secretsmanager_secret.app -var public_url=https://os.example.com -var certificate_arn=YOUR_ACM_ARN -var image_tag=COMMIT
   ```
2. Put a value in each secret you use. `DATABASE_URL`, `DIRECT_URL`, `AUTH_SECRET` and `ENCRYPTION_KEY` are required.
   ```bash
   aws secretsmanager put-secret-value --secret-id notify-os-production/AUTH_SECRET --secret-string "$(openssl rand -base64 32)"
   ```
3. Build and push both images, tagged with the git commit. Sign in first with `aws ecr get-login-password`.
   ```bash
   docker build --target app --build-arg AUTH_URL=https://os.example.com -t APP_REPOSITORY:COMMIT .
   docker build --target worker -t WORKER_REPOSITORY:COMMIT .
   docker push APP_REPOSITORY:COMMIT
   docker push WORKER_REPOSITORY:COMMIT
   ```
4. Apply everything, listing every secret you filled in as `enabled_secrets`.
   ```bash
   terraform apply -var public_url=https://os.example.com -var certificate_arn=YOUR_ACM_ARN -var image_tag=COMMIT -var 'enabled_secrets=["DATABASE_URL","DIRECT_URL","AUTH_SECRET","ENCRYPTION_KEY","OPENAI_API_KEY"]'
   ```
5. Point the domain at the `load_balancer_dns` output.
6. Run migrations as a one-off task, then the seed the same way with `npm run db:seed`.
   ```bash
   aws ecs run-task --cluster notify-os-production --launch-type FARGATE --task-definition notify-os-production-worker --network-configuration "awsvpcConfiguration={subnets=[PRIVATE_SUBNET],securityGroups=[TASK_SECURITY_GROUP]}" --overrides '{"containerOverrides":[{"name":"worker","command":["npx","prisma","migrate","deploy"]}]}'
   ```

## Later deployments
Build and push with a new commit tag, run any new migrations with the worker image from that commit, then `terraform apply` with the new `image_tag`. ECS replaces tasks gradually, and rolls back if the new ones fail their health check.

## Webhooks
Register these once the domain is live:
- Paystack dashboard: `https://YOUR_DOMAIN/api/v1/webhooks/paystack`
- M-Pesa: the app sends its own callback address with each request, built from `AUTH_URL` and `MPESA_CALLBACK_TOKEN`.

## Status
`terraform fmt` and `validate` run in `.github/workflows/ci.yml`. This code has not been applied to a real AWS account.
