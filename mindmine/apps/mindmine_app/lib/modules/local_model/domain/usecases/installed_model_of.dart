import 'package:collection/collection.dart';
import 'package:fast_immutable_collections/fast_immutable_collections.dart';
import 'package:mindmine/modules/local_model/domain/models/local_model.dart';
import 'package:mindmine/modules/local_model/domain/models/model_sources.dart';

LocalModel? installedModelOf(IList<LocalModel> models, KnownModel known) =>
    models.firstWhereOrNull(
      (model) => known.file?.isFileOf(model.name) ?? false,
    );
