import 'dart:io';

import 'package:mindmine/shared/services/helper_process/bundled_helper.dart';

const _nodeFolder = 'node';
const _nodeName = 'node';
const _botFolder = 'bot';

File bundledNodeExecutable() =>
    bundledHelperExecutable(folder: _nodeFolder, name: _nodeName);

Directory bundledBotDirectory() => bundledResourceDirectory(_botFolder);
