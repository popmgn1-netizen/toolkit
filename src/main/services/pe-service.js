'use strict';

/**
 * Windows PE resource operations, built on `resedit` (MIT).
 *
 * The approach is adapted from the IconConverter reference project, with
 * additional validation, signature detection, backups, output verification and
 * language-aware icon-group replacement.
 */
const fs = require('node:fs');
const path = require('node:path');
const {
  NtExecutable,
  NtExecutableResource,
  Data,
  Resource,
} = require('resedit');
const logger = require('../lib/logger');
const { buildSingleIco, icoDataUrl, validateIcoForPe } = require('../lib/ico');
const { makeBackupPath } = require('../lib/paths');
const {
  existingFile,
  PE_EXTENSIONS,
  MAX_PE_BYTES,
  MAX_ICO_BYTES,
} = require('../lib/validation');
const { writeAtomic } = require('./file-service');

const RT_ICON = 3;
const RT_GROUP_ICON = 14;

class PeService {
  constructor({ settings, history, fileService }) {
    this.settings = settings;
    this.history = history;
    this.fileService = fileService;
  }

  readPe(filePath) {
    const file = existingFile(filePath, PE_EXTENSIONS, 'Executable');
    if (file.size > MAX_PE_BYTES) throw new Error('The executable is larger than 512 MB.');
    const buffer = fs.readFileSync(file.path);
    const info = inspectPeHeaders(buffer);
    if (!info.valid) throw new Error('This file is not a valid Windows PE executable.');
    let nt;
    try {
      nt = NtExecutable.from(buffer, { ignoreCert: true });
    } catch (err) {
      throw new Error(`The PE file could not be parsed: ${err.message}`);
    }
    let resource;
    try {
      resource = NtExecutableResource.from(nt);
    } catch (err) {
      throw new Error(`The resource section could not be read: ${err.message}`);
    }
    return { file, buffer, nt, resource, info };
  }

  inspect(filePath) {
    const { file, buffer, resource, info } = this.readPe(filePath);
    const groups = collectGroups(resource.entries);
    const version = readVersionInfo(resource.entries);
    return {
      path: file.path,
      name: file.name,
      size: file.size,
      extension: path.extname(file.name).toLowerCase(),
      architecture: info.architecture,
      is32Bit: info.is32Bit,
      signed: info.signed,
      certificateSize: info.certificateSize,
      checksum: info.checksum,
      version,
      groups: groups.map((g) => ({
        index: g.index,
        id: g.id,
        lang: g.lang,
        icons: g.icons.map((icon) => ({
          width: icon.width,
          height: icon.height,
          bpp: icon.bpp,
          colors: icon.colors,
          bytes: icon.dataSize,
          preview: icon.preview,
        })),
      })),
      warnings: buildWarnings(info, groups),
    };
  }

  inspectIco(filePath) {
    const file = existingFile(filePath, new Set(['.ico', '.cur']), 'Icon file');
    if (file.size > MAX_ICO_BYTES) throw new Error('The icon file is larger than 20 MB.');
    const buffer = fs.readFileSync(file.path);
    const parsed = validateIcoForPe(buffer);
    return {
      path: file.path,
      name: file.name,
      size: file.size,
      images: parsed.entries.map((e) => ({
        width: e.width,
        height: e.height,
        bpp: e.bpp,
        bytes: e.bytesInRes,
        png: e.isPng,
        preview: icoDataUrl(e.previewIco),
      })),
    };
  }

  extractIco({ targetPath, groupIndex, savePath }) {
    const { file, resource, info } = this.readPe(targetPath);
    const groups = collectGroups(resource.entries);
    if (!groups.length) throw new Error('This file does not contain any icon groups.');
    const index = Number.isInteger(groupIndex) ? groupIndex : 0;
    const group = groups[index];
    if (!group) throw new Error('The selected icon group could not be found.');
    const ico = buildIcoFromGroup(group);
    const defaultName = `${path.basename(file.name, path.extname(file.name))}-icon.ico`;

    if (savePath) {
      if (!/\.ico$/i.test(savePath)) throw new Error('Choose a file name ending in .ico.');
      writeAtomic(savePath, ico);
      this.record('extract', file, savePath, group, ico.length, info);
      return { path: savePath, bytes: ico.length, groupIndex: index, icons: group.icons.length };
    }

    return this.fileService.saveBytes({
      data: ico,
      defaultName,
      filters: [{ name: 'Windows icon', extensions: ['ico'] }],
      title: 'Save extracted icon',
    }).then((result) => {
      if (!result.canceled) {
        this.record('extract', file, result.path, group, ico.length, info);
        return { ...result, groupIndex: index, icons: group.icons.length };
      }
      return { canceled: true };
    });
  }

  async applyIco({
    targetPath,
    icoPath,
    replaceAllGroups = true,
    groupIndices = [],
    inPlace = false,
    acknowledgeRisk = false,
    outputPath,
  }) {
    const started = Date.now();
    const { file, buffer, nt, resource, info } = this.readPe(targetPath);
    const icoFile = existingFile(icoPath, new Set(['.ico', '.cur']), 'Icon file');
    if (icoFile.size > MAX_ICO_BYTES) throw new Error('The icon file is larger than 20 MB.');
    const icoBuffer = fs.readFileSync(icoFile.path);
    const parsedIco = validateIcoForPe(icoBuffer);

    // Reuse resedit's converter so PNG and DIB entries are both handled.
    let iconItems;
    try {
      const dataFile = Data.IconFile.from(icoBuffer);
      if (!dataFile.icons || dataFile.icons.length === 0) {
        throw new Error('The ICO file does not contain any images.');
      }
      iconItems = dataFile.icons.map((item) => item.data);
    } catch (err) {
      throw new Error(`The icon file could not be read: ${err.message}`);
    }

    const groups = collectGroups(resource.entries);
    if (groups.length === 0) {
      logger.info('No icon group found; creating a new group.');
      Resource.IconGroupEntry.replaceIconsForResource(resource.entries, 1, 0, iconItems);
    } else {
      const selected = replaceAllGroups
        ? groups
        : groups.filter((g) => groupIndices.includes(g.index));
      if (!selected.length) throw new Error('Select at least one icon group to replace.');
      for (const group of selected) {
        Resource.IconGroupEntry.replaceIconsForResource(
          resource.entries,
          group.id,
          group.lang,
          iconItems,
        );
      }
    }

    if (inPlace && !acknowledgeRisk) {
      throw new Error('In-place modification requires explicit acknowledgement of the signature risk.');
    }

    resource.outputResource(nt);
    const generated = Buffer.from(nt.generate());
    verifyGenerated(generated);

    if (inPlace) {
      const keepBackup = this.settings.get().autoBackup !== false;
      const backupPath = keepBackup ? makeBackupPath(file.path) : null;
      if (backupPath) fs.copyFileSync(file.path, backupPath);
      try {
        writeAtomic(file.path, generated);
      } catch (err) {
        const backupNote = backupPath ? ` A backup was kept at ${backupPath}.` : ' The original file was not changed.';
        throw new Error(`The modified file could not be written.${backupNote} ${err.message}`);
      }
      const result = {
        path: file.path,
        backupPath: backupPath || '',
        bytes: generated.length,
        replacedHelpers: groups.length === 0 ? 1 : (replaceAllGroups ? groups.length : groupIndices.length),
        iconCount: parsedIco.entries.length,
        inPlace: true,
      };
      this.record('replace', file, file.path, null, generated.length, info, {
        status: 'success',
        backupPath,
        icoName: icoFile.name,
        icoPath: icoFile.path,
        iconCount: parsedIco.entries.length,
        durationMs: Date.now() - started,
      });
      return result;
    }

    const base = path.basename(file.name, path.extname(file.name));
    const ext = path.extname(file.name);
    const suffix = this.settings.get().exeNameSuffix || '-iconized';
    const defaultName = `${base}${suffix}${ext}`;
    const saved = await this.fileService.saveBytes({
      data: generated,
      defaultName,
      filters: [{ name: ext === '.dll' ? 'Dynamic library' : 'Executable', extensions: [ext.replace('.', '') || 'exe'] }],
      title: 'Save modified copy',
      defaultDir: outputPath ? path.dirname(outputPath) : undefined,
    });
    if (saved.canceled) return { canceled: true };
    const result = {
      ...saved,
      replacedHelpers: groups.length === 0 ? 1 : (replaceAllGroups ? groups.length : groupIndices.length),
      iconCount: parsedIco.entries.length,
      inPlace: false,
    };
    this.record('replace', file, saved.path, null, generated.length, info, {
      status: 'success',
      icoName: icoFile.name,
      icoPath: icoFile.path,
      iconCount: parsedIco.entries.length,
      durationMs: Date.now() - started,
    });
    return result;
  }

  record(action, file, outputPath, group, bytes, info, extra = {}) {
    try {
      this.history.add({
        module: 'exe',
        action: action === 'extract' ? 'Extracted icon' : 'Replaced executable icon',
        title: path.basename(file.path),
        status: extra.status || 'success',
        message: action === 'extract'
          ? `Extracted ${group.icons.length} icon image(s)${group ? ` from group ${group.id}` : ''}.`
          : `Replaced icon resources in ${info.architecture} executable.`,
        inputPaths: action === 'extract' ? [file.path] : [file.path, extra.icoPath || extra.icoName || ''].filter(Boolean),
        outputPaths: [outputPath],
        details: {
          architecture: info.architecture,
          signed: info.signed,
          bytes,
          groupIndex: group ? group.index : null,
          backupPath: extra.backupPath || '',
          iconCount: extra.iconCount || (group ? group.icons.length : 0),
        },
        durationMs: extra.durationMs || 0,
      });
    } catch (err) {
      logger.warn('Could not write history entry.', { error: err.message });
    }
  }
}

/** Build an ICO from one PE icon group without re-encoding individual images. */
function buildIcoFromGroup(group) {
  if (!group.icons.length) throw new Error('The selected icon group is empty.');
  const images = group.icons.map((icon) => ({
    width: icon.width,
    height: icon.height,
    colors: icon.colors,
    planes: icon.planes,
    bpp: icon.bpp,
    data: icon.data,
  }));
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  for (let i = 0; i < images.length; i += 1) {
    const image = images[i];
    const base = 6 + i * 16;
    header.writeUInt8(image.width >= 256 ? 0 : image.width, base);
    header.writeUInt8(image.height >= 256 ? 0 : image.height, base + 1);
    header.writeUInt8(image.colors || 0, base + 2);
    header.writeUInt8(0, base + 3);
    header.writeUInt16LE(image.planes || 1, base + 4);
    header.writeUInt16LE(image.bpp || 32, base + 6);
    header.writeUInt32LE(image.data.length, base + 8);
    header.writeUInt32LE(offset, base + 12);
    offset += image.data.length;
  }
  return Buffer.concat([header, ...images.map((i) => i.data)]);
}

function collectGroups(entries) {
  const groupEntries = entries.filter((e) => e.type === RT_GROUP_ICON);
  let parsedGroups;
  try {
    parsedGroups = Resource.IconGroupEntry.fromEntries(entries);
  } catch (err) {
    logger.warn('Icon group parsing failed.', { error: err.message });
    parsedGroups = [];
  }
  return parsedGroups.map((group, index) => {
    const icons = [];
    for (const item of group.icons) {
      const entry = entries.find((e) => e.type === RT_ICON
        && e.id === item.iconID
        && (e.lang === group.lang || group.lang === undefined));
      if (!entry || !entry.bin) continue;
      const data = Buffer.from(entry.bin);
      icons.push({
        width: item.width || 256,
        height: item.height || 256,
        colors: item.colors,
        planes: item.planes || 1,
        bpp: item.bitCount || 32,
        dataSize: data.length,
        data,
        preview: icoDataUrl(buildSingleIco({
          width: item.width || 256,
          height: item.height || 256,
          colors: item.colors,
          planes: item.planes || 1,
          bpp: item.bitCount || 32,
          data,
        })),
      });
    }
    return {
      index,
      id: group.id,
      lang: group.lang,
      icons,
      entry: groupEntries[index],
    };
  }).filter((g) => g !== null);
}

function inspectPeHeaders(buffer) {
  const result = {
    valid: false,
    architecture: 'unknown',
    is32Bit: false,
    signed: false,
    certificateSize: 0,
    checksum: null,
  };
  if (buffer.length < 0x40) return result;
  if (buffer[0] !== 0x4d || buffer[1] !== 0x5a) return result;
  const peOffset = buffer.readUInt32LE(0x3c);
  if (peOffset + 24 > buffer.length) return result;
  if (buffer.toString('ascii', peOffset, peOffset + 4) !== 'PE\u0000\u0000') return result;
  const machine = buffer.readUInt16LE(peOffset + 4);
  const optionalOffset = peOffset + 24;
  if (optionalOffset + 2 > buffer.length) return result;
  const magic = buffer.readUInt16LE(optionalOffset);
  const is32Bit = magic === 0x10b;
  if (!is32Bit && magic !== 0x20b) return result;
  result.valid = true;
  result.is32Bit = is32Bit;
  result.architecture = machineName(machine);
  const checksumOffset = optionalOffset + 64;
  if (checksumOffset + 4 <= buffer.length) result.checksum = buffer.readUInt32LE(checksumOffset);

  const securityDirOffset = optionalOffset + (is32Bit ? 96 : 112) + 4 * 8;
  if (securityDirOffset + 8 <= buffer.length) {
    const certSize = buffer.readUInt32LE(securityDirOffset + 4);
    result.certificateSize = certSize;
    result.signed = certSize > 0;
  }
  return result;
}

function machineName(machine) {
  switch (machine) {
    case 0x014c: return 'x86 (32-bit)';
    case 0x8664: return 'x64';
    case 0xaa64: return 'ARM64';
    case 0x01c4: return 'ARM';
    default: return `Unknown (0x${machine.toString(16)})`;
  }
}

function readVersionInfo(entries) {
  try {
    const infos = Resource.VersionInfo.fromEntries(entries);
    if (!infos.length) return null;
    const info = infos[0];
    const languages = info.getAllLanguagesForStringValues();
    const values = languages.length ? info.getStringValues(languages[0]) : {};
    return {
      productName: values.ProductName || '',
      description: values.FileDescription || '',
      company: values.CompanyName || '',
      fileVersion: values.FileVersion || '',
      productVersion: values.ProductVersion || '',
    };
  } catch {
    return null;
  }
}

function buildWarnings(info, groups) {
  const warnings = [];
  if (info.signed) {
    warnings.push('This file has a digital signature. Replacing resources will invalidate it.');
  }
  if (!groups.length) warnings.push('No icon resources were found. A new icon group will be created.');
  if (groups.some((g) => g.icons.length === 0)) {
    warnings.push('One or more icon groups reference missing image resources.');
  }
  return warnings;
}

function verifyGenerated(buffer) {
  try {
    const nt = NtExecutable.from(buffer, { ignoreCert: true });
    const resource = NtExecutableResource.from(nt);
    if (!resource.entries.some((e) => e.type === RT_GROUP_ICON)) {
      throw new Error('No icon group resources are present after modification.');
    }
  } catch (err) {
    throw new Error(`The modified executable failed verification and was not written: ${err.message}`);
  }
}

module.exports = { PeService, collectGroups, inspectPeHeaders };
