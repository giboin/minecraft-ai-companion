import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/local_model/domain/models/model_sources.dart';

ModelService? serviceOf(IList<ModelService> services, String? api) =>
    services.firstWhereOrNull((service) => service.api == api);
