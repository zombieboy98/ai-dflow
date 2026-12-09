import { queryValue } from "./postgres.ts";

export async function resetTestData(): Promise<void> {
  await queryValue((sql) =>
    sql.begin(async (transaction) => {
      await transaction`set local lock_timeout = '3s'`;
      await transaction`
        update private.change_request_intake_slot
        set lease_id = null, expires_at = '-infinity'
        where singleton
      `;
      await transaction`
        truncate table
          private.developer_runs,
          private.change_request_cooldowns,
          delivery.workflow_events,
          delivery.qa_runs,
          delivery.change_requests,
          delivery.tasks
        restart identity
      `;
      return [{ value: null }];
    }),
  );
}
