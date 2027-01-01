import smokeUrl from "../assets/coverage/smoke.png";
import fullRotateUrl from "../assets/coverage/full-rotate.png";
import wizardsLogoUrl from "../assets/WWizards_Primary_Icon.png";
import { teamLogoUrl } from "../api.js";
import { COVERAGE_ICON_OPTIONS } from "./coverageGraphicExport.js";
import {
  buildPlayerHeadshotCandidates, drawBackdrop, drawContain, drawContainBottom,
  drawLateRedBadge, drawLogo, ensureMatchupExportFonts, EXPORT_FONT_FAMILIES, EXPORT_HEIGHT, EXPORT_WIDTH, getPlayerExportLabel,
  loadExportBackgroundImage, loadFirstImage, makeCanvas,
} from "./matchupGraphicExport.js";

export const COVERAGE_BADGES = [
  ...COVERAGE_ICON_OPTIONS,
  { key: "late-red", label: "Late Red" },
  { key: "big-blitz", label: "Big Blitz" },
  { key: "smoke", label: "SMOKE", url: smokeUrl },
  { key: "full-rotate", label: "Full Rotate", url: fullRotateUrl },
];
export const ROSTER_LOGO = "roster";
export const BLANK_COVERAGE = "blank";

function label(context, value, x, y, width, size, color = "#fff", family = EXPORT_FONT_FAMILIES.body) {
  context.font = `700 ${size}px ${family}`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillStyle = color;
  context.fillText(value, x, y, width);
  return Math.min(context.measureText(value).width, width);
}

function line(context, x, y, endX, endY, width = 2) {
  context.beginPath();
  context.strokeStyle = "#fff";
  context.lineWidth = width;
  context.moveTo(x, y);
  context.lineTo(endX, endY);
  context.stroke();
}

function drawSmokeLabel(context, x, y, diameter) {
  context.save();
  context.font = `700 ${diameter * 0.27}px ${EXPORT_FONT_FAMILIES.header}`;
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.strokeStyle = "#333";
  context.lineWidth = Math.max(2, diameter * 0.018);
  context.lineJoin = "round";
  context.strokeText("SMOKE", x, y + diameter * 0.27, diameter * 0.72);
  label(context, "SMOKE", x, y + diameter * 0.27, diameter * 0.72, diameter * 0.27,
    "#fff", EXPORT_FONT_FAMILIES.header);
  context.restore();
}

function drawBadge(context, key, image, x, y, diameter) {
  if (key === "smoke" && image) {
    const radius = diameter / 2;
    context.save();
    context.beginPath();
    context.moveTo(x, y - radius);
    context.lineTo(x + radius, y + radius);
    context.lineTo(x - radius, y + radius);
    context.closePath();
    context.clip();
    context.fillStyle = "#808080";
    context.fillRect(x - radius, y - radius, diameter, diameter);
    // Map the artwork's triangle bounds to the badge; clip all exterior glow.
    const width = image.naturalWidth, height = image.naturalHeight;
    context.globalAlpha = 0.22;
    context.drawImage(image, width * 0.006, height * 0.062, width * 0.983, height * 0.863,
      x - radius, y - radius, diameter, diameter);
    context.restore();
    context.save();
    context.beginPath();
    context.moveTo(x, y - radius);
    context.lineTo(x + radius, y + radius);
    context.lineTo(x - radius, y + radius);
    context.closePath();
    context.strokeStyle = "#fff";
    context.lineWidth = 2;
    context.stroke();
    context.restore();
    drawSmokeLabel(context, x, y, diameter);
    return;
  }
  if (image) {
    drawContain(context, image, x - diameter / 2, y - diameter / 2, diameter, diameter);
    return;
  }
  if (key === "late-red") {
    drawLateRedBadge(context, x, y, diameter);
    return;
  }
  const radius = diameter / 2;
  const triangle = key === "big-blitz" || key === "smoke";
  context.beginPath();
  if (triangle) {
    context.moveTo(x, y - radius);
    context.lineTo(x + radius, y + radius);
    context.lineTo(x - radius, y + radius);
    context.closePath();
  } else {
    context.arc(x, y, radius - 1, 0, 2 * Math.PI);
  }
  context.fillStyle = key === "smoke" ? "#808080" : triangle ? "#ffbf00" : "#20242b";
  context.fill();
  context.strokeStyle = "#fff";
  context.lineWidth = 2;
  context.stroke();

  if (key === "smoke") {
    drawSmokeLabel(context, x, y, diameter);
    return;
  }
  const words = triangle ? ["BIG", "BLITZ"] : [
    COVERAGE_BADGES.find((badge) => badge.key === key)?.label.toUpperCase() || "",
  ];
  words.forEach((word, index) => {
    const offset = triangle ? diameter * (0.01 + 0.27 * index) : diameter * (index - (words.length - 1) / 2) * 0.28;
    label(context, word, x, y + offset, diameter * 0.72, diameter * 0.27,
      triangle ? "#101010" : "#fff", EXPORT_FONT_FAMILIES.header);
  });
}

function drawArrow(context, x, y, width) {
  const halfWidth = width / 2;
  const halfHeight = width * 0.32;
  const neck = x + width * 0.05;
  context.beginPath();
  context.moveTo(x - halfWidth, y - halfHeight / 3);
  context.lineTo(neck, y - halfHeight / 3);
  context.lineTo(neck, y - halfHeight);
  context.lineTo(x + halfWidth, y);
  context.lineTo(neck, y + halfHeight);
  context.lineTo(neck, y + halfHeight / 3);
  context.lineTo(x - halfWidth, y + halfHeight / 3);
  context.closePath();
  context.fillStyle = "#fff";
  context.fill();
}

function drawSituationTag(context, text, x, badgeTop, diameter, slotWidth) {
  const size = Math.min(24, diameter * 0.16);
  const height = size + 12;
  const bottom = badgeTop - Math.min(19, diameter * 0.14);
  const top = bottom - height;
  const horizontalPadding = 13;
  context.font = `600 ${size}px system-ui, sans-serif`;
  const textWidth = Math.min(context.measureText(text).width, Math.min(slotWidth - 12, diameter * 1.15) - 2 * horizontalPadding);
  const width = textWidth + 2 * horizontalPadding;
  context.beginPath();
  context.roundRect(x - width / 2, top, width, height, height / 2);
  context.fillStyle = "#181e29";
  context.fill();
  context.lineWidth = 1.5;
  context.strokeStyle = "#758298";
  context.stroke();
  context.fillStyle = "#eef1f6";
  context.textAlign = "center";
  context.textBaseline = "middle";
  context.fillText(text, x, top + height / 2, textWidth);
}

function drawCoverages(context, entry, badgeImages, x, y, width, maxDiameter) {
  const badges = entry.badges.filter(({ key }) => key);
  const step = badges.length === 2 ? Math.min(width / 2, maxDiameter * 1.42) : 0;
  const diameter = Math.min(maxDiameter, badges.length === 2 ? step * 0.77 : width);
  for (const [index, badge] of badges.entries()) {
    if (badge.key === BLANK_COVERAGE) continue;
    const badgeX = x + (index - (badges.length - 1) / 2) * step;
    const situation = badge.situation.trim();
    if (situation) drawSituationTag(context, situation, badgeX, y - diameter / 2, diameter, step || width);
    drawBadge(context, badge.key, badgeImages[badge.key], badgeX, y, diameter);
  }
  if (entry.progression && badges.length === 2 && badges.every(({ key }) => key !== BLANK_COVERAGE)) {
    const gap = step - diameter;
    drawArrow(context, x, y, Math.min(46, gap * 0.55));
  }
}

const playerKey = (player) => `${player.personId}:${player.teamId}`;

function drawSubjects(context, entry, portraits, x, y, width, height, portraitSize) {
  if (entry.subject === "blank") return;
  if (entry.subject === "label") {
    label(context, entry.label.trim().toUpperCase(), x, y + height / 2, width, Math.min(64, height * 0.43));
    return;
  }
  entry.players.forEach((player, index) => {
    const slotWidth = Math.min(width / entry.players.length, height * 1.45);
    const center = x + (index - (entry.players.length - 1) / 2) * slotWidth;
    const portrait = portraits[playerKey(player)];
    const captionHeight = entry.showNames || !portrait ? Math.min(52, height * 0.25) : 0;
    if (portrait) {
      drawContainBottom(context, portrait, center - portraitSize.width / 2, y, portraitSize.width, portraitSize.height);
    }
    if (captionHeight) {
      const name = player.displayName.trim().toUpperCase() || getPlayerExportLabel(player);
      const gap = Math.min(15, captionHeight * 0.28);
      label(context, name, center, portrait ? y + portraitSize.height + captionHeight / 2 + gap : y + height / 2,
        slotWidth * 0.95, Math.min(49, captionHeight), "#fff", EXPORT_FONT_FAMILIES.header);
    }
  });
}

export function getVisibleCoverageColumns(draft) {
  return draft[draft.layout].map((column) => column.filter((entry) => (
    entry.subject === "blank"
    || entry.badges.some(({ key }) => key === BLANK_COVERAGE)
    || ((entry.subject === "label" ? entry.label.trim() : entry.players.length) && entry.badges.some(({ key }) => key))
  ))).filter((column) => column.length);
}

export async function renderCoverages2(draft) {
  const columns = getVisibleCoverageColumns(draft);
  const entries = columns.flat();
  const players = new Map(entries.filter((entry) => entry.subject === "players")
    .flatMap((entry) => entry.players.map((player) => [playerKey(player), player])));
  const badgeKeys = new Set(entries.flatMap((entry) => entry.badges.map(({ key }) => key)));
  const logoTeamId = draft.logo === ROSTER_LOGO ? draft.roster : draft.logo;
  const [background, logo, portraitEntries, badgeEntries] = await Promise.all([
    loadExportBackgroundImage(),
    logoTeamId ? loadFirstImage([logoTeamId === "1610612764" ? wizardsLogoUrl : teamLogoUrl(logoTeamId, draft.league)]) : null,
    Promise.all([...players].map(async ([key, player]) => [
      key, await loadFirstImage(buildPlayerHeadshotCandidates(player), { headshot: true }),
    ])),
    Promise.all(COVERAGE_BADGES.filter(({ key, url }) => badgeKeys.has(key) && url)
      .map(async ({ key, url }) => [key, await loadFirstImage([url])])),
    ensureMatchupExportFonts(),
  ]);
  const portraits = Object.fromEntries(portraitEntries);
  const badges = Object.fromEntries(badgeEntries);
  const { canvas, context } = makeCanvas(EXPORT_WIDTH, EXPORT_HEIGHT, "#090909");
  drawBackdrop(context, background);
  drawLogo(context, logo);
  const header = draft.header.trim().toUpperCase();
  if (header) {
    const width = label(context, header, 960, 176, 1360, 146, "#fff", EXPORT_FONT_FAMILIES.header);
    line(context, 960 - width / 2, 226, 960 + width / 2, 226, 6);
  }

  const review = draft.layout === "review";
  const left = 64;
  const available = EXPORT_WIDTH - left * 2;
  const chains = columns.map((column) => column.some((entry) => entry.badges.filter(({ key }) => key).length > 1));
  const weights = review && chains.length === 2 && chains[0] !== chains[1] ? chains.map((chain) => chain ? 1.24 : 1) : chains.map(() => 1);
  const weightSum = weights.reduce((sum, weight) => sum + weight, 0);
  const reviewRowHeight = Math.min(360, 768 / Math.max(1, ...columns.map((column) => column.length)));
  const columnWidths = weights.map((weight) => available * weight / weightSum);
  const subjectWidths = columnWidths.map((width) => review ? width * 0.43 : width - 36);
  const subjectHeight = review ? reviewRowHeight - 32 : 383;
  const playerSlotWidths = columns.flatMap((column, index) => column
    .filter(({ subject, players }) => subject === "players" && players.length)
    .map(({ players }) => subjectWidths[index] / players.length));
  const showAnyPlayerNames = entries.some(({ subject, players, showNames }) => subject === "players" && players.length && showNames);
  const portraitSize = {
    width: Math.min(subjectHeight * 1.45, ...playerSlotWidths) * 0.94,
    height: subjectHeight - (showAnyPlayerNames ? Math.min(52, subjectHeight * 0.25) : 0),
  };
  const hasSituationTags = entries.some((entry) => (
    entry.badges.some(({ key, situation }) => key && key !== BLANK_COVERAGE && situation.trim())
  ));
  const spotlightBadgeY = columns.length < 3 && hasSituationTags ? 851 : 835;
  let columnStart = left;
  columns.forEach((column, index) => {
    const width = columnWidths[index];
    if (index) line(context, columnStart, review ? 258 : 307, columnStart, 1016);
    const center = columnStart + width / 2;
    if (review) {
      column.forEach((entry, row) => {
        const top = 260 + row * reviewRowHeight;
        drawSubjects(context, entry, portraits, columnStart + width * 0.24, top + 12, subjectWidths[index], subjectHeight, portraitSize);
        drawCoverages(context, entry, badges, columnStart + width * 0.71,
          top + reviewRowHeight / 2 + 10, width * 0.53, Math.min(200, reviewRowHeight * 0.7));
      });
    } else {
      drawSubjects(context, column[0], portraits, center, 265, subjectWidths[index], subjectHeight, portraitSize);
      drawCoverages(context, column[0], badges, center, spotlightBadgeY, width - 48, columns.length === 3 ? 205 : 252);
    }
    columnStart += width;
  });
  return {
    canvas,
    missingPortraits: [...players].filter(([key]) => !portraits[key]).map(([, player]) => player.fullName),
    missingLogo: Boolean(logoTeamId && !logo),
  };
}
