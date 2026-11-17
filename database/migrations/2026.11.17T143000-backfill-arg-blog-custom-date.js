'use strict';

const TABLE_NAME = 'arg_blogs';

const normalizeColumnName = (value) => value.replaceAll('_', '').toLowerCase();

const findColumn = (columnInfo, attributeName) => {
  const normalizedAttribute = normalizeColumnName(attributeName);
  return Object.keys(columnInfo).find(
    (columnName) => normalizeColumnName(columnName) === normalizedAttribute
  );
};

module.exports = {
  async up(knex) {
    if (!(await knex.schema.hasTable(TABLE_NAME))) return;

    const columnInfo = await knex(TABLE_NAME).columnInfo();
    const customDateColumn = findColumn(columnInfo, 'customDate');
    const publishedAtColumn = findColumn(columnInfo, 'publishedAt');
    const createdAtColumn = findColumn(columnInfo, 'createdAt');

    if (!customDateColumn || (!publishedAtColumn && !createdAtColumn)) return;

    const sourceColumns = [publishedAtColumn, createdAtColumn].filter(Boolean);
    const rows = await knex(TABLE_NAME)
      .select(['id', customDateColumn, ...sourceColumns])
      .whereNull(customDateColumn);

    for (const row of rows) {
      const sourceDate = row[publishedAtColumn] || row[createdAtColumn];
      if (!sourceDate) continue;

      const parsedDate = new Date(sourceDate);
      if (Number.isNaN(parsedDate.getTime())) continue;

      await knex(TABLE_NAME)
        .where({ id: row.id })
        .update({ [customDateColumn]: parsedDate.toISOString().slice(0, 10) });
    }
  },

  async down() {
    // The original NULL values cannot be distinguished safely after backfilling.
  },
};
