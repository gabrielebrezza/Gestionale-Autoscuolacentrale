const fs = require('fs');
const path = require('path');
const archiver = require('archiver');

// Only the explicitly selected export directories and file types are read.
async function* listFiles(root, relativeDir, extensions) {
    const dir = path.join(root, relativeDir);
    let stat;
    try {
        stat = await fs.promises.lstat(dir);
    } catch (error) {
        if (error.code === 'ENOENT') return;
        throw error;
    }
    if (!stat.isDirectory() || stat.isSymbolicLink()) return;
    const actualDir = await fs.promises.realpath(dir);
    if (path.relative(root, actualDir) !== relativeDir.split('/').join(path.sep)) return;

    const entries = await fs.promises.opendir(dir);
    for await (const entry of entries) {
        const relative = path.join(relativeDir, entry.name);
        if (entry.isDirectory()) {
            yield* listFiles(root, relative, extensions);
        } else if (entry.isFile() && extensions.includes(path.extname(entry.name).toLowerCase())) {
            yield relative;
        }
    }
}

async function downloadMigrationArchive(req, res, root, filename, directories) {
    let archive;
    try {
        root = await fs.promises.realpath(root);
        // Check the expected top-level paths before sending response headers.
        const files = [];
        for (const [directory, extensions] of directories) {
            for await (const relative of listFiles(root, directory, extensions)) {
                files.push(relative);
            }
        }
        if (!files.length) return res.status(404).send('Nessun file da esportare.');

        res.set({
            'Content-Type': 'application/zip',
            'Content-Disposition': 'attachment; filename="' + filename + '"',
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff'
        });
        archive = archiver('zip', { zlib: { level: 1 }, forceZip64: true });
        const fail = (error) => {
            console.error('Errore esportazione migrazione:', error.code || error.message);
            archive.abort();
            if (!res.headersSent) {
                res.removeHeader('Content-Disposition');
                res.type('text/plain').status(500).end('Esportazione non riuscita.');
            }
            else res.destroy();
        };
        archive.on('error', fail);
        archive.on('warning', fail);
        res.on('close', () => {
            if (!res.writableFinished) archive.abort();
        });
        archive.pipe(res);
        for (const relative of files) {
            archive.file(path.join(root, relative), { name: relative.split(path.sep).join('/') });
        }
        await archive.finalize();
    } catch (error) {
        if (archive) archive.abort();
        console.error('Errore esportazione migrazione:', error.code || error.message);
        if (!res.headersSent) {
            res.removeHeader('Content-Disposition');
            res.type('text/plain').status(500).send('Esportazione non riuscita.');
        }
        else res.destroy();
    }
}

module.exports = downloadMigrationArchive;
