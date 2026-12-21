/** Same item, different punctuation or capitals: "Whole Milk, 1 gal." and "whole milk 1 gal" match. */
export const normName = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
