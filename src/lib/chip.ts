// The round filter chip above the recipe lists, shared by Strikk and Sy so the wish list
// looks the same in both. Fixed colours, never mode-dependent.
export const chip = (on: boolean) =>
  `shrink-0 h-8 px-3 rounded-full text-sm whitespace-nowrap border ${on ? 'bg-stone-800 text-white border-stone-800' : 'bg-white text-stone-700 border-stone-200'}`
