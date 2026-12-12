# Studio's instruments

Sampled instruments for Studio's instrument tracks. The page loads an instrument only when a track uses it.

| Folder | Instrument | Source | Licence |
| --- | --- | --- | --- |
| `piano/` | Grand piano | [Salamander Grand Piano V3](https://github.com/sfzinstruments/SalamanderGrandPiano) by Alexander Holm, a Yamaha C5 | [CC-BY 3.0](https://creativecommons.org/licenses/by/3.0/) |
| `strings/` | Strings | [VSCO 2 Community Edition](https://github.com/sgossner/VSCO-2-CE) by Versilian Studios: violin, viola and cello sections and a solo double bass, sustained with vibrato | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `trumpet/`, `trombone/`, `horn/`, `tuba/` | Trumpet, trombone, French horn, tuba | [VSCO 2 Community Edition](https://github.com/sgossner/VSCO-2-CE) by Versilian Studios: one player each, sustained | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `flute/`, `oboe/`, `clarinet/`, `bassoon/` | Flute, oboe, clarinet, bassoon | [VSCO 2 Community Edition](https://github.com/sgossner/VSCO-2-CE) by Versilian Studios: one player each, sustained (the flute and oboe with vibrato) | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) |
| `drums/` | Drum kit | [Virtuosity Drums](https://github.com/sfzinstruments/virtuosity_drums) by Versilian Studios, played by Austin McMahon: kick, snare, two toms, hi-hat, ride, flat ride and crash | [CC0](https://creativecommons.org/publicdomain/zero/1.0/) |

The files are made by `scripts/instruments/`, not by hand: each script says what it keeps and how it shortens the notes,
`pack.py` how the files are laid out, and `sustained.py` how the strings, brass and woodwinds loop.
