class Grafo {
    constructor() {
        this.vertices = {}; // Almacena los vértices y sus arcos
    }

    // Añadir un vértice al grafo
    añadirVertice(v) {
        if (!this.vertices[v]) {
            this.vertices[v] = {};
        }
    }

    // Borrar un vértice del grafo
    borrarVertice(v) {
        if (this.vertices[v]) {
            // Eliminar todos los arcos asociados al vértice
            for (let adyacente in this.vertices[v]) {
                delete this.vertices[adyacente][v]; // Borrar referencia en vértices adyacentes
            }
            delete this.vertices[v]; // Borrar el vértice
        }
    }

    // Crear una unión (arco) entre dos vértices con un peso
    union(v1, v2, peso = 1) {
        this.añadirVertice(v1);
        this.añadirVertice(v2);
        this.vertices[v1][v2] = peso; // Añadir o actualizar el peso entre v1 y v2
        this.vertices[v2][v1] = peso; // Añadir o actualizar el peso entre v2 y v1 (grafo no dirigido)
    }

    // Borrar un arco entre dos vértices
    borrarArco(v1, v2) {
        if (this.vertices[v1]) delete this.vertices[v1][v2];
        if (this.vertices[v2]) delete this.vertices[v2][v1];
    }

    // Verificar si dos vértices son adyacentes
    esAdyacente(v1, v2) {
        return this.vertices[v1]?.hasOwnProperty(v2) || false;
    }

    // Ingresar el peso entre dos vértices ya existentes
    ingresarPeso(v1, v2, peso) {
        if (this.esAdyacente(v1, v2)) {
            this.vertices[v1][v2] = peso;
            this.vertices[v2][v1] = peso; // Grafo no dirigido
        }
    }

    // Imprimir el grafo
    imprimirGrafo() {
        for (let vertice in this.vertices) {
            const conexiones = Object.entries(this.vertices[vertice])
                .map(([adyacente, peso]) => `${adyacente} (peso: ${peso})`)
                .join(', ');
            console.log(`${vertice} -> ${conexiones}`);
        }
    }
}

const grafo = new Grafo();
