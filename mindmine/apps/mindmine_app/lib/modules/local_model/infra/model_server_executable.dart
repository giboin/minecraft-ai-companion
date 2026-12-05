import 'dart:io';

import 'package:mindmine/shared/services/helper_process/bundled_helper.dart';

const _serverFolder = 'llama';
const _serverName = 'llama-server';

File bundledModelServerExecutable() =>
    bundledHelperExecutable(folder: _serverFolder, name: _serverName);
