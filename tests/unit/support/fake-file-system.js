// @ts-check
/**
 * In-memory stand-in for the parts of the File System Access API that TabPack
 * uses: directory and file handles, writables, removeEntry and the permission
 * methods. It lets the writer and destination modules run under `node --test`.
 *
 * Failure injection (set on the root, shared by every child directory):
 * - `failWritesFor`: file names or root-relative paths whose writes fail on
 *   `write()`; the writable is aborted and nothing is committed.
 * - `failDirectory`: a directory name (or list) whose `getDirectoryHandle`
 *   call always fails.
 * - `failRemoveFor`: entry names whose `removeEntry` call fails.
 *
 * Inspection helpers on the root: `tree()` returns sorted root-relative paths
 * (directories end in `/`), `readText(path)` returns a committed file's text,
 * and `seed(files)` creates files from a `{ "a/b.txt": "text" }` map.
 */

/**
 * @param {string} name
 * @param {string} message
 */
function domError(name, message) {
  return new DOMException(message, name);
}

/**
 * @typedef {object} FakeFileSystemOptions
 * @property {string[]=} failWritesFor
 * @property {string | string[]=} failDirectory
 * @property {string[]=} failRemoveFor
 * @property {PermissionState=} queryPermission
 * @property {PermissionState=} requestPermission
 */

export class FakeFileHandle {
  /**
   * @param {string} name
   * @param {FakeDirectoryHandle} parent
   */
  constructor(name, parent) {
    this.kind = "file";
    this.name = name;
    this.parent = parent;
    /** @type {Blob} */
    this.blob = new Blob([]);
  }

  get path() {
    return joinPath(this.parent.path, this.name);
  }

  async getFile() {
    return this.blob;
  }

  /** @param {{ keepExistingData?: boolean }=} options */
  async createWritable(options = {}) {
    const handle = this;
    /** @type {Array<Blob | string>} */
    const parts = options.keepExistingData ? [handle.blob] : [];
    let finished = false;
    const root = handle.parent.root;

    return {
      /** @param {Blob | string} data */
      async write(data) {
        if (finished) {
          throw new TypeError("The writable is already closed.");
        }
        if (root.shouldFailWrite(handle)) {
          throw domError("InvalidStateError", `Injected write failure for ${handle.path}`);
        }
        parts.push(data);
      },
      async close() {
        if (finished) {
          throw new TypeError("The writable is already closed.");
        }
        finished = true;
        handle.blob = new Blob(parts);
        root.writeLog.push(handle.path);
      },
      async abort() {
        finished = true;
      }
    };
  }
}

export class FakeDirectoryHandle {
  /**
   * @param {string} name
   * @param {FakeDirectoryHandle | null=} parent
   * @param {FakeFileSystemOptions=} options
   */
  constructor(name, parent = null, options = {}) {
    this.kind = "directory";
    this.name = name;
    this.parent = parent;
    /** @type {FakeDirectoryHandle} */
    this.root = parent ? parent.root : this;
    /** @type {Map<string, FakeFileHandle | FakeDirectoryHandle>} */
    this.entries = new Map();
    if (!parent) {
      /** @type {FakeFileSystemOptions} */
      this.options = { ...options };
      /** @type {PermissionState} */
      this.permissionState = options.queryPermission || "granted";
      /** @type {PermissionState} */
      this.requestPermissionResult = options.requestPermission || "granted";
      /** @type {string[]} committed file writes, in order */
      this.writeLog = [];
      /** @type {string[]} removeEntry calls, in order */
      this.removeLog = [];
      /** @type {Array<{ mode?: string }>} */
      this.permissionRequests = [];
    }
  }

  get path() {
    if (!this.parent) {
      return "";
    }
    return joinPath(this.parent.path, this.name);
  }

  /**
   * @param {string} name
   * @param {{ create?: boolean }=} options
   */
  async getFileHandle(name, options = {}) {
    const existing = this.entries.get(name);
    if (existing instanceof FakeDirectoryHandle) {
      throw domError("TypeMismatchError", `${name} is a directory.`);
    }
    if (existing) {
      return existing;
    }
    if (!options.create) {
      throw domError("NotFoundError", `${name} was not found.`);
    }
    const handle = new FakeFileHandle(name, this);
    this.entries.set(name, handle);
    return handle;
  }

  /**
   * @param {string} name
   * @param {{ create?: boolean }=} options
   */
  async getDirectoryHandle(name, options = {}) {
    if (this.root.shouldFailDirectory(name)) {
      throw domError("NotAllowedError", `Injected directory failure for ${name}`);
    }
    const existing = this.entries.get(name);
    if (existing instanceof FakeFileHandle) {
      throw domError("TypeMismatchError", `${name} is a file.`);
    }
    if (existing) {
      return existing;
    }
    if (!options.create) {
      throw domError("NotFoundError", `${name} was not found.`);
    }
    const handle = new FakeDirectoryHandle(name, this);
    this.entries.set(name, handle);
    return handle;
  }

  /**
   * @param {string} name
   * @param {{ recursive?: boolean }=} options
   */
  async removeEntry(name, options = {}) {
    const existing = this.entries.get(name);
    if (!existing) {
      throw domError("NotFoundError", `${name} was not found.`);
    }
    if ((this.root.options.failRemoveFor || []).includes(name)) {
      throw domError("NotAllowedError", `Injected remove failure for ${name}`);
    }
    if (existing instanceof FakeDirectoryHandle && existing.entries.size > 0 && !options.recursive) {
      throw domError("InvalidModificationError", `${name} is not empty.`);
    }
    this.entries.delete(name);
    this.root.removeLog.push(joinPath(this.path, name));
  }

  /** @param {{ mode?: "read" | "readwrite" }=} _descriptor */
  async queryPermission(_descriptor) {
    return this.root.permissionState;
  }

  /** @param {{ mode?: "read" | "readwrite" }=} descriptor */
  async requestPermission(descriptor) {
    this.root.permissionRequests.push(descriptor || {});
    this.root.permissionState = this.root.requestPermissionResult;
    return this.root.permissionState;
  }

  /** @param {FakeFileHandle} handle */
  shouldFailWrite(handle) {
    const targets = this.options.failWritesFor || [];
    return targets.includes(handle.name) || targets.includes(handle.path);
  }

  /** @param {string} name */
  shouldFailDirectory(name) {
    const target = this.options.failDirectory;
    if (!target) {
      return false;
    }
    return Array.isArray(target) ? target.includes(name) : target === name;
  }

  /** Sorted root-relative paths; directories end with `/`. */
  tree() {
    /** @type {string[]} */
    const paths = [];
    /** @param {FakeDirectoryHandle} directory */
    const walk = (directory) => {
      for (const entry of directory.entries.values()) {
        if (entry instanceof FakeDirectoryHandle) {
          paths.push(`${entry.path}/`);
          walk(entry);
        } else {
          paths.push(entry.path);
        }
      }
    };
    walk(this);
    return paths.sort();
  }

  /** @param {string} path */
  lookup(path) {
    /** @type {FakeDirectoryHandle | FakeFileHandle | undefined} */
    let current = this;
    for (const segment of path.split("/").filter(Boolean)) {
      if (!(current instanceof FakeDirectoryHandle)) {
        return undefined;
      }
      current = current.entries.get(segment);
    }
    return current;
  }

  /** @param {string} path */
  async readText(path) {
    const entry = this.lookup(path);
    if (!(entry instanceof FakeFileHandle)) {
      throw new Error(`No file at ${path}`);
    }
    return entry.blob.text();
  }

  /**
   * Create files (and their parent folders) from a path-to-text map.
   * @param {Record<string, string>} files
   */
  async seed(files) {
    for (const [path, text] of Object.entries(files)) {
      const segments = path.split("/");
      const fileName = segments.pop();
      /** @type {FakeDirectoryHandle} */
      let directory = this;
      for (const segment of segments) {
        directory = /** @type {FakeDirectoryHandle} */ (await directory.getDirectoryHandle(segment, { create: true }));
      }
      const handle = /** @type {FakeFileHandle} */ (await directory.getFileHandle(fileName, { create: true }));
      handle.blob = new Blob([text]);
    }
    return this;
  }
}

/** @param {FakeFileSystemOptions=} options */
export function createFakeFileSystem(options = {}) {
  return new FakeDirectoryHandle("root", null, options);
}

/**
 * @param {string} parent
 * @param {string} name
 */
function joinPath(parent, name) {
  return parent ? `${parent}/${name}` : name;
}
