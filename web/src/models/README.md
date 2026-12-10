# Models

## `yamnet-genres.bin`: genre classifier

Lacquer recognises genres with **YAMNet**, Google's audio event classifier trained on AudioSet
([tensorflow/models, research/audioset/yamnet](https://github.com/tensorflow/models/tree/master/research/audioset/yamnet)).
YAMNet and its weights are released under the Apache License 2.0; see [LICENSE-YAMNET](LICENSE-YAMNET).
Apache-2.0 is compatible with Lacquer's GPL-3.0.

The weights here are a modified version of Google's `yamnet.h5`, made by
[`scripts/yamnet/convert.py`](../../../scripts/yamnet/convert.py):

- each batch normalisation is folded into the convolution before it;
- the classifier keeps only the 60 music genre classes (AudioSet classes 211 to 270) of YAMNet's 521;
- every weight is stored as an 8-bit integer with one scale per output channel (3.3 MB instead of 15 MB).

On 10 Creative Commons tracks, the converted model's genre scores correlated with the original's at 0.997 or more, and
picked the same top genre every time. The engine's tests check that it still matches.

It is fetched from this site only when a mix is loaded, and runs in the browser like the rest of Lacquer.
