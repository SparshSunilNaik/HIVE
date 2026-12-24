import { rng } from './random.ts';

const FIRST = `Pip Juniper Mochi Clover Biscuit Hazel Bram Poppy Fig Maple Otis Wren Tansy Basil Nettle Olive Rowan Pepper Sorrel Miso
Teasel Bramble Marigold Finch Cricket Plum Thistle Barley Honey Sage Fennel Dot Ollie Nutmeg Peach Robin Saffron Moss Ivy Tolly
Quill Acorn Bean Cosmo Daisy Elm Fern Gus Hopper Indi Jasper Kit Linnet Minnow Noodle Oakley Pebble Quince Ruby Sprout
Tuppence Uma Violet Waffle Xander Yuki Ziggy Alba Bobbin Cocoa Dilly Ember Flora Ginger Hollis Isla Jinx Kiko Lark Mabel
Nora Opal Percy Remy Suki Toffee Umber Vesper Willow Yarrow Zuri Anise Birdie Cedar Doyle Edie Fable Gale Hugo Inky
Jam Koa Lumi Merle Nico Orla Pickle Rusty Soot Tilly Ulla Vern Winnie Yoyo Zinnia Arlo Button Crumpet Dune Echo Figgy`.split(/\s+/);
const LAST = `Fernwood Applegate Honeydew Pennywhistle Mossbank Teacup Brightwater Lanternby Thimble Hollyhock Copperpot Marsh Underhill Button
Goosefeather Rainbarrel Oatfield Puddle Starling Nightcap Windmill Bellflower Cobble Dewdrop Elderberry Foxglove Greengage Hearth Inkwell Jamjar
Kettle Larkspur Meadow Nutshell Orchard Pinecone Quilt Riverstone Snowdrop Turnip Umbrella Vale Wickett Yarn Zephyr Amberley Birchall Candlewick
Driftwood Eaves Flint Gable Hazelnut Ivory Juniperus Knoll Lilypad Mulberry Noon Oakleaf Peppercorn Quarry Rosehip Saltmarsh`.split(/\s+/);

/** Distinct names for a colony. First names repeat only after all of them are used. */
export function agentName(index: number): string {
  const random = rng(977);
  const order = FIRST.map((name) => ({ name, k: random() })).sort((a, b) => a.k - b.k);
  const first = order[index % order.length]!.name;
  const round = Math.floor(index / order.length);
  return `${first} ${LAST[(index * 7 + round * 13 + round) % LAST.length]}`;
}
