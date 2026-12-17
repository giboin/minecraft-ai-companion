import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/patterns/domain/models/brick_shape.dart';
import 'package:mindmine/modules/patterns/domain/models/step_shape.dart';
import 'package:mindmine/modules/patterns/infra/adapters/brick_shape_adapter.dart';
import 'package:mindmine/modules/patterns/infra/adapters/step_shape_adapter.dart';
import 'package:mindmine/shared/services/mind_server/mind_server_providers.dart';
import 'package:riverpod_annotation/riverpod_annotation.dart';

part 'schema_providers.g.dart';

@riverpod
Future<Object?> _patternSchema(Ref ref) => ref
    .watch(mindServerServiceProvider)
    .request('pattern-schema', const IList.empty());

@riverpod
Future<IList<StepShape>> stepShapes(Ref ref) async =>
    adaptStepShapes(await ref.watch(_patternSchemaProvider.future));

@riverpod
Future<IList<BrickShape>> brickShapes(Ref ref) async =>
    adaptBrickShapes(await ref.watch(_patternSchemaProvider.future));
