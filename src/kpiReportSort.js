export function sortKpiRows(input, sort) {
  const rows = [...(Array.isArray(input) ? input : [])];
  if (sort) rows.sort((a, b) => {
    if (sort.key === "player") {
      const name = row => String(row.player || "").replace(/^#\d+\s*/, "");
      return name(a).localeCompare(name(b), undefined, { sensitivity: "base", numeric: true }) * (sort.direction === "ascending" ? 1 : -1);
    }
    const number = row => {
      const value = row.values?.[sort.key];
      return value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value)) ? Number(value) : null;
    };
    const av = number(a), bv = number(b);
    if (av === null || bv === null) return av === bv ? 0 : av === null ? 1 : -1;
    return (av - bv) * (sort.direction === "ascending" ? 1 : -1);
  });
  return rows;
}
