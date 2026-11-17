'use strict';

const TABLE_NAME = 'arg_blogs';
const FIELD_NAMES = ['description', 'Content1', 'Content2'];

const normalizeColumnName = (value) => value.replaceAll('_', '').toLowerCase();

const textToBlocks = (value) => {
  if (Array.isArray(value)) return value;
  if (value && typeof value === 'object') return [value];
  if (typeof value !== 'string' || value.trim() === '') return [];

  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    // Plain text is converted below.
  }

  return value
    .split(/\r?\n\s*\r?\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean)
    .map((text) => ({
      type: 'paragraph',
      children: [{ type: 'text', text }],
    }));
};

const getColumns = async (knex) => {
  const columnInfo = await knex(TABLE_NAME).columnInfo();

  return FIELD_NAMES.map((fieldName) => {
    const normalizedFieldName = normalizeColumnName(fieldName);
    const actualName = Object.keys(columnInfo).find(
      (columnName) => normalizeColumnName(columnName) === normalizedFieldName
    );

    return actualName
      ? { name: actualName, type: String(columnInfo[actualName].type).toLowerCase() }
      : null;
  }).filter(Boolean);
};

const serializeTextColumn = async (knex, columnName) => {
  const rows = await knex(TABLE_NAME).select(['id', columnName]);

  for (const row of rows) {
    if (row[columnName] == null) continue;

    await knex(TABLE_NAME)
      .where({ id: row.id })
      .update({ [columnName]: JSON.stringify(textToBlocks(row[columnName])) });
  }
};

const changeColumnToJson = async (knex, columnName) => {
  const client = knex.client.config.client;

  if (client === 'pg' || client === 'postgres' || client === 'postgresql') {
    await knex.raw(
      'ALTER TABLE ?? ALTER COLUMN ?? TYPE jsonb USING CASE WHEN ?? IS NULL THEN NULL ELSE ??::jsonb END',
      [TABLE_NAME, columnName, columnName, columnName]
    );
  } else if (client === 'mysql' || client === 'mysql2') {
    await knex.raw('ALTER TABLE ?? MODIFY ?? JSON NULL', [TABLE_NAME, columnName]);
  } else if (!client.includes('sqlite')) {
    throw new Error(`Unsupported database client for Blocks repair: ${client}`);
  }
};

module.exports = {
  async up(knex) {
    if (!(await knex.schema.hasTable(TABLE_NAME))) return;

    const columns = await getColumns(knex);

    for (const { name, type } of columns) {
      if (type.includes('json')) continue;
      await serializeTextColumn(knex, name);
      await changeColumnToJson(knex, name);
    }
  },

  async down() {
    // This repair preserves content; reverting would discard rich-text formatting.
  },
};
