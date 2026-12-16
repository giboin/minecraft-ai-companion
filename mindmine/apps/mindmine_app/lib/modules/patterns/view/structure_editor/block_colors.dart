import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:flutter/painting.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:mindmine/modules/patterns/domain/usecases/block_color.dart';
import 'package:mindmine/modules/patterns/infra/patterns_providers.dart';

// ignore: mindmine_lints/avoid_comments, a workaround
// The colour of each block, read from its icon; the colour of its name while
// the icon loads or when it does not load.
IMap<String, Color> watchBlockColors(
  WidgetRef ref, {
  required String? agentName,
  required Iterable<String> blocks,
}) => {
  for (final block in blocks.toSet())
    block:
        ref
            .watch(blockColorProvider(agentName: agentName, block: block))
            .value ??
        fallbackColor(block),
}.lock;
