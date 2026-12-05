'use strict';

const titleKeyOf = (kind, id) => `${kind}:${id}`;
const listKind = (item) => item?.kind === 'series' || item?.isSeries || item?.episodes?.length > 0 ? 'series' : 'movie';

module.exports = { titleKeyOf, listKind };
