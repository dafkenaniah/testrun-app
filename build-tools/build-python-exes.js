const { exec } = require('child_process');
const fs = require('fs');
const path = require('path');

const baseDir = path.join(__dirname, '..', 'Base');
const outputDir = path.join(baseDir, 'exe');

if (!fs.existsSync(outputDir)) {
    fs.mkdirSync(outputDir);
}

fs.readdir(baseDir, (err, files) => {
    if (err) {
        console.error('Could not list the directory.', err);
        process.exit(1);
    }

    files.forEach((file, index) => {
        if (path.extname(file) === '.py') {
            const scriptPath = path.join(baseDir, file);
            const command = `pyinstaller --onefile --distpath "${outputDir}" "${scriptPath}"`;

            exec(command, (error, stdout, stderr) => {
                if (error) {
                    console.error(`exec error: ${error}`);
                    return;
                }
                console.log(`stdout: ${stdout}`);
                console.error(`stderr: ${stderr}`);
            });
        }
    });
});
