'use strict';

const TABLE_NAME = 'arg_blogs';
const FIELD_NAMES = ['description', 'Content1', 'Content2'];

const textToBlocks = (value) => {
  if (Array.isArray(value)) {
    return value;
  }

  if (value && typeof value === 'object') {
    return [value];
  }

  if (typeof value !== 'string' || value.trim() === '') {
    return [];
  }

  try {
    const parsed = JSON.parse(value);
    if (Array.isArray(parsed)) {
      return parsed;
    }
  } catch {
    // The existing value is plain text and needs to be converted.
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

const blocksToText = (value) => {
  if (value == null) {
    return value;
  }

  let blocks = value;
  if (typeof blocks === 'string') {
    try {
      blocks = JSON.parse(blocks);
    } catch {
      return blocks;
    }
  }

  if (!Array.isArray(blocks)) {
    return String(blocks);
  }

  const readChildren = (children = []) =>
    children
      .map((child) => {
        if (typeof child?.text === 'string') return child.text;
        return readChildren(child?.children);
      })
      .join('');

  return blocks
    .map((block) => {
      if (block?.type === 'list') {
        return (block.children || [])
          .map((item) => readChildren(item.children))
          .join('\n');
      }
      return readChildren(block?.children);
    })
    .filter(Boolean)
    .join('\n\n');
};

const getColumns = async (knex) => {
  const columnInfo = await knex(TABLE_NAME).columnInfo();

  return FIELD_NAMES.map((fieldName) => {
    const actualName = Object.keys(columnInfo).find(
      (columnName) => columnName.toLowerCase() === fieldName.toLowerCase()
    );

    return actualName
      ? { name: actualName, type: String(columnInfo[actualName].type).toLowerCase() }
      : null;
  }).filter(Boolean);
};

const serializeExistingText = async (knex, columns) => {
  const rows = await knex(TABLE_NAME).select(['id', ...columns.map(({ name }) => name)]);

  for (const row of rows) {
    const updates = {};

    for (const { name, type } of columns) {
      if (type.includes('json')) continue;
      if (row[name] == null) continue;
      updates[name] = JSON.stringify(textToBlocks(row[name]));
    }

    if (Object.keys(updates).length > 0) {
      await knex(TABLE_NAME).where({ id: row.id }).update(updates);
    }
  }
};

const changeColumnsToJson = async (knex, columns) => {
  const client = knex.client.config.client;

  for (const { name, type } of columns) {
    if (type.includes('json')) continue;

    if (client === 'pg' || client === 'postgres' || client === 'postgresql') {
      await knex.raw(
        'ALTER TABLE ?? ALTER COLUMN ?? TYPE jsonb USING CASE WHEN ?? IS NULL THEN NULL ELSE ??::jsonb END',
        [TABLE_NAME, name, name, name]
      );
    } else if (client === 'mysql' || client === 'mysql2') {
      await knex.raw('ALTER TABLE ?? MODIFY ?? JSON NULL', [TABLE_NAME, name]);
    } else if (!client.includes('sqlite')) {
      throw new Error(`Unsupported database client for Blocks migration: ${client}`);
    }
  }
};

const changeColumnsToText = async (knex, columns) => {
  const client = knex.client.config.client;

  for (const { name, type } of columns) {
    if (!type.includes('json')) continue;

    if (client === 'pg' || client === 'postgres' || client === 'postgresql') {
      await knex.raw('ALTER TABLE ?? ALTER COLUMN ?? TYPE text USING ??::text', [
        TABLE_NAME,
        name,
        name,
      ]);
    } else if (client === 'mysql' || client === 'mysql2') {
      await knex.raw('ALTER TABLE ?? MODIFY ?? LONGTEXT NULL', [TABLE_NAME, name]);
    } else if (!client.includes('sqlite')) {
      throw new Error(`Unsupported database client for Blocks rollback: ${client}`);
    }
  }
};

module.exports = {
  async up(knex) {
    if (!(await knex.schema.hasTable(TABLE_NAME))) return;

    const columns = await getColumns(knex);
    await serializeExistingText(knex, columns);
    await changeColumnsToJson(knex, columns);
  },

  async down(knex) {
    if (!(await knex.schema.hasTable(TABLE_NAME))) return;

    const columns = await getColumns(knex);
    await changeColumnsToText(knex, columns);

    const textColumns = await getColumns(knex);
    const rows = await knex(TABLE_NAME).select(['id', ...textColumns.map(({ name }) => name)]);

    for (const row of rows) {
      const updates = Object.fromEntries(
        textColumns.map(({ name }) => [name, blocksToText(row[name])])
      );
      await knex(TABLE_NAME).where({ id: row.id }).update(updates);
    }
  },
};
